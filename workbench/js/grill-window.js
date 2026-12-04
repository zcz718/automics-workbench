// Guided Grill Me window. It steps through the three rows of #grill inside a native dialog.
// Answers live in the controller only: this module reads them from getState() and writes them
// with setAnswer(). Local state is presentation only: the step, the phase, the one-time
// auto-open flag and the element that gets focus back when the window closes.

const STEPS = ['organism', 'context', 'claim'];
const LABELS = {
  organism: { human: 'Human', mouse: 'Mouse', unknown: 'Any organism' },
  context: { tissue: 'Tissue', cell_line: 'Cell line', unknown: 'Any context' },
  claim: { expression: 'Expression', survival: 'Survival', causation: 'Causation', unknown: 'Any claim' },
};
const PICK_MS = 120;
const LEAVE_MS = 145;
const CLOSE_MS = 210;
const DONE_MS = 380;

function summaryText(grill) {
  const parts = STEPS.filter((f) => grill[f] !== 'unknown').map((f) => LABELS[f][grill[f]]);
  return parts.length ? parts.join(' / ') : 'Broad';
}

// Returns null when the page has no native dialog (for example a fake DOM in tests). The caller
// then keeps its plain radio listeners, and nothing below touches the DOM.
export function mountGrill({ doc = document, win = window, getState, setAnswer }) {
  const dialog = doc.getElementById('grill');
  if (!dialog || typeof dialog.showModal !== 'function') return null;
  const rows = [...dialog.querySelectorAll('.grill-row')];
  const openBtn = doc.getElementById('grill-open');
  if (rows.length !== STEPS.length || !openBtn) return null;

  const resetBtn = doc.getElementById('grill-reset');
  const summaryEl = doc.getElementById('grill-summary');
  const countEl = doc.getElementById('grill-step-count');
  const fillEl = doc.getElementById('grill-progress-fill');
  const skipBtn = doc.getElementById('grill-skip');
  const backBtn = doc.getElementById('grill-back');
  const crumbsEl = doc.getElementById('grill-crumbs');
  const readyEl = doc.getElementById('grill-ready');
  const question = doc.getElementById('question');

  let step = 0;
  let busy = false;
  let completed = false;
  let autoOpened = false;
  let opener = null;
  let timers = [];
  let scrollLock = null;

  const reduced = () => Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  const nerdyRadio = () => doc.querySelector('input[name="mode"][value="nerdy"]');
  const returnTarget = () => (opener?.isConnected && !opener.hidden ? opener : nerdyRadio());

  // Every delayed step goes through here, so dismissal or reopening can cancel it.
  function later(fn, ms) {
    const id = win.setTimeout(() => {
      timers = timers.filter((t) => t !== id);
      fn();
    }, ms);
    timers.push(id);
  }

  function cancelTimers() {
    for (const id of timers) win.clearTimeout(id);
    timers = [];
  }

  function syncRadios(grill) {
    for (const input of dialog.querySelectorAll('input[data-grill]')) {
      input.checked = grill[input.dataset.grill] === input.value;
    }
  }

  // Moves focus to the checked option of the active row (or its first option). Focus must move
  // before a row is hidden, or key events stop reaching the dialog.
  function focusActive(index) {
    if (!dialog.open) return;
    const row = rows[index];
    const target = row.querySelector('input[data-grill]:checked') ?? row.querySelector('input[data-grill]');
    target?.focus({ preventScroll: true });
  }

  // Tab stops inside the dialog: enabled buttons and the checked radio of the visible row, in DOM
  // order. An element with a hidden ancestor, or with no layout box, is not visible. A radio with
  // opacity 0 still has a layout box, so it counts.
  function tabStops() {
    const visible = (el) => el.getClientRects().length > 0 && !el.closest('[hidden]');
    return [...dialog.querySelectorAll('button:not(:disabled), input[data-grill]:checked')].filter(visible);
  }

  // Body scroll is locked while the dialog is open. The previous inline value comes back on close.
  function lockBody() {
    if (scrollLock === null) {
      scrollLock = doc.body.style.overflow;
      doc.body.style.overflow = 'hidden';
    }
  }

  function unlockBody() {
    if (scrollLock !== null) {
      doc.body.style.overflow = scrollLock;
      scrollLock = null;
    }
  }

  function renderCrumbs(grill) {
    if (!crumbsEl) return;
    crumbsEl.textContent = '';
    for (let i = 0; i < step; i += 1) {
      const field = STEPS[i];
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'grill-crumb';
      btn.textContent = grill[field] === 'unknown' ? 'Broad' : LABELS[field][grill[field]];
      btn.addEventListener('click', () => goTo(i));
      crumbsEl.append(btn);
    }
  }

  function showStep(index) {
    step = index;
    rows.forEach((row, i) => {
      row.hidden = i !== index;
      row.classList.remove('is-entering', 'is-leaving');
      delete row.dataset.phase;
    });
    for (const label of dialog.querySelectorAll('.grill-option.is-picked')) label.classList.remove('is-picked');
    if (!reduced()) {
      rows[index].classList.add('is-entering');
      rows[index].dataset.phase = 'entering';
    }
    if (countEl) countEl.textContent = `Question ${index + 1} of ${STEPS.length}`;
    if (fillEl) fillEl.style.width = `${((index + 1) / STEPS.length) * 100}%`;
    if (backBtn) backBtn.hidden = index === 0;
    if (readyEl) readyEl.hidden = true;
    syncRadios(getState().grill);
    renderCrumbs(getState().grill);
    focusActive(index);
  }

  function goTo(index) {
    if (busy || index === step || index < 0 || index >= STEPS.length || !dialog.open) return;
    if (reduced() || rows[step].hidden) {
      showStep(index);
      return;
    }
    busy = true;
    rows[step].classList.add('is-leaving');
    rows[step].dataset.phase = 'leaving';
    later(() => {
      busy = false;
      showStep(index);
    }, LEAVE_MS);
  }

  function finish() {
    busy = true;
    completed = true;
    const done = () => {
      rows[step].hidden = true;
      if (countEl) countEl.textContent = 'Ready';
      if (fillEl) fillEl.style.width = '100%';
      if (backBtn) backBtn.hidden = true;
      if (crumbsEl) crumbsEl.textContent = '';
      if (readyEl) {
        readyEl.textContent = `Scope set for your next check. ${summaryText(getState().grill)}.`;
        readyEl.hidden = false;
        readyEl.focus?.({ preventScroll: true });
      }
      later(() => {
        busy = false;
        dismiss({ focusTarget: question });
      }, DONE_MS);
    };
    if (reduced()) {
      done();
    } else {
      rows[step].classList.add('is-leaving');
      later(done, LEAVE_MS);
    }
  }

  // A click on a radio is the only pick path (one listener per radio, the same one when it is
  // already checked). Enter on a focused radio and the digits 1-4 call it too.
  function pick(input) {
    const field = input.dataset.grill;
    const allowed =
      !busy &&
      !completed &&
      dialog.open &&
      dialog.dataset.state !== 'closing' &&
      field === STEPS[step] &&
      rows[step].contains(input);
    if (!allowed) {
      // The native radio already changed on click. Put it back to the controller's answer.
      syncRadios(getState().grill);
      return;
    }
    busy = true;
    input.closest('.grill-option')?.classList.add('is-picked');
    setAnswer(field, input.value);
    const next = () => {
      busy = false;
      if (step < STEPS.length - 1) goTo(step + 1);
      else finish();
    };
    if (reduced()) next();
    else later(next, PICK_MS);
  }

  function open(from, startStep = 0) {
    if (getState().mode !== 'nerdy') return false;
    if (dialog.open && dialog.dataset.state !== 'closing') return false;
    cancelTimers();
    busy = false;
    completed = false;
    opener = from;
    syncRadios(getState().grill);
    showStep(startStep);
    if (!reduced()) dialog.dataset.state = 'opening';
    if (!dialog.open) dialog.showModal();
    lockBody();
    void dialog.offsetWidth;
    dialog.dataset.state = 'open';
    focusActive(startStep);
    return true;
  }

  function dismiss({ focusTarget } = {}) {
    if (!dialog.open || dialog.dataset.state === 'closing') return;
    cancelTimers();
    const target = focusTarget ?? (completed ? question : returnTarget());
    const close = () => {
      busy = false;
      dialog.close();
      dialog.dataset.state = 'closed';
      target?.focus?.();
    };
    if (reduced()) {
      close();
      return;
    }
    busy = true;
    dialog.dataset.state = 'closing';
    later(close, CLOSE_MS);
  }

  function reset() {
    for (const field of STEPS) setAnswer(field, 'unknown');
    if (dialog.open && !busy) {
      completed = false;
      goTo(0);
    } else if (!dialog.open) {
      // Reset is hidden once the answers are cleared, so focus moves to Guide me.
      openBtn.focus({ preventScroll: true });
    }
  }

  dialog.dataset.state = 'closed';
  if (readyEl) readyEl.tabIndex = -1;
  for (const input of dialog.querySelectorAll('input[data-grill]')) {
    input.addEventListener('click', () => pick(input));
  }
  dialog.addEventListener('keydown', (e) => {
    // Modified keys belong to the browser or the page, not to this window.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' && e.target.matches?.('input[data-grill]')) {
      e.preventDefault();
      pick(e.target);
      return;
    }
    if (e.key === 'Tab') {
      // Native Tab would hand focus to the browser after the last control. Redirect only at the ends.
      const stops = tabStops();
      const at = stops.indexOf(e.target);
      let next = null;
      if (at === -1) next = e.shiftKey ? stops.at(-1) : stops[0];
      else if (e.shiftKey && at === 0) next = stops.at(-1);
      else if (!e.shiftKey && at === stops.length - 1) next = stops[0];
      if (next) {
        e.preventDefault();
        next.focus({ preventScroll: true });
      }
      return;
    }
    if (/^[1-4]$/.test(e.key)) {
      const input = rows[step].querySelectorAll('.grill-option input[data-grill]')[Number(e.key) - 1];
      if (input) {
        e.preventDefault();
        pick(input);
      }
    }
  });
  // Escape: the browser would close the dialog at once. Handling it here keeps the fade and focus.
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    dismiss();
  });
  // A click on the backdrop lands on the dialog itself, because .grill-window covers the content.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dismiss();
  });
  // Closed by any other route: drop the timers so no late callback runs.
  dialog.addEventListener('close', () => {
    cancelTimers();
    unlockBody();
    busy = false;
    dialog.dataset.state = 'closed';
  });

  openBtn.addEventListener('click', () => open(openBtn, 0));
  resetBtn?.addEventListener('click', reset);
  backBtn?.addEventListener('click', () => goTo(step - 1));
  skipBtn?.addEventListener('click', () => dismiss());

  return {
    // Called by render after the native checked state is synced.
    update(state) {
      const grill = state.grill;
      syncRadios(grill);
      const narrowed = STEPS.some((f) => grill[f] !== 'unknown');
      if (summaryEl) summaryEl.textContent = summaryText(grill);
      openBtn.textContent = narrowed ? 'Change' : 'Guide me';
      if (resetBtn) resetBtn.hidden = !narrowed;
      if (dialog.open) renderCrumbs(grill);
    },
    // Called after a topbar mode change. Only the first Daily to Nerdy switch on the home stage
    // opens the window. Saved-mode start-up and active-stage switches never open it.
    onModeChange(prior, next) {
      if (next === 'daily') {
        if (dialog.open) dismiss({ focusTarget: nerdyRadio() });
        return;
      }
      if (next === 'nerdy' && prior === 'daily' && !autoOpened && doc.body.dataset.stage === 'home') {
        if (open(nerdyRadio(), 0)) autoOpened = true;
      }
    },
  };
}
