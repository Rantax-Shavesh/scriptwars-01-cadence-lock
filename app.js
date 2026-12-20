'use strict';

/* CadenceLock (Lite) — keystroke rhythm authenticator.
   Pure vanilla JS. Timing capture uses performance.now() only. */

// ---------- Constants (fixed by the brief) ----------

const STORAGE_PROFILE = 'cadencelock.profile.v1';
const STORAGE_HISTORY = 'cadencelock.history.v1';
const PASS_MARK = 70; // % needed to unlock (passphrase must also match)
const TOLERANCE_DEFAULT = 150; // ms; slider min=50 max=400 step=10
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Insert']);

const RUNS_REQUIRED = 3;
const HISTORY_LIMIT = 5;
const CLEAR_DELAY_MS = 600;
const BAR_OK = 0.7; // per-interval score that counts as a match
const DEFAULT_PASSPHRASE = 'script wars 2026';

// ---------- State ----------

const state = {
  view: 'enroll', // 'enroll' | 'verify'
  mode: 'strict', // 'strict' | 'normalized'
  passphrase: DEFAULT_PASSPHRASE,
  profile: null,
  history: [],
  enrollRuns: [],
  keyTimes: [], // performance.now() per character of the active input
  toleranceMs: TOLERANCE_DEFAULT,
  lastAttempt: null, // last scored attempt (kept for live re-scoring)
  clearTimer: 0,
};

const dom = {};

// ---------- Pure helpers (exposed for QA and the README) ----------

function getIntervals(timestamps) {
  const deltas = [];
  for (let i = 1; i < timestamps.length; i++) deltas.push(timestamps[i] - timestamps[i - 1]);
  return deltas;
}

function intervalScore(expected, actual, toleranceMs) {
  if (!(toleranceMs > 0)) return 0;
  return Math.max(0, 1 - Math.abs(actual - expected) / toleranceMs);
}

function scoreAttempt(actualDeltas, expectedDeltas, { toleranceMs, mode }) {
  if (!Array.isArray(actualDeltas) || !Array.isArray(expectedDeltas) || actualDeltas.length === 0 || actualDeltas.length !== expectedDeltas.length) {
    return { perInterval: [], similarityPct: 0, passed: false };
  }

  let compareDeltas = actualDeltas;
  if (mode === 'normalized') {
    const sumExpected = expectedDeltas.reduce((total, d) => total + d, 0);
    const sumActual = actualDeltas.reduce((total, d) => total + d, 0);
    const scale = sumActual > 0 ? sumExpected / sumActual : 1;
    compareDeltas = actualDeltas.map((d) => d * scale);
  }

  const perInterval = expectedDeltas.map((expected, i) => ({
    expected,
    actual: actualDeltas[i],
    score: intervalScore(expected, compareDeltas[i], toleranceMs),
  }));

  const mean = perInterval.reduce((total, row) => total + row.score, 0) / perInterval.length;
  const similarityPct = Math.round(100 * mean);
  return { perInterval, similarityPct, passed: similarityPct >= PASS_MARK };
}

// ---------- Storage ----------

function loadProfile() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_PROFILE);
  } catch (err) {
    return null;
  }
  if (!raw) return null;
  try {
    const profile = JSON.parse(raw);
    const valid = profile && typeof profile.passphrase === 'string' && Array.isArray(profile.avgDeltas)
      && profile.avgDeltas.length > 0 && profile.avgDeltas.every((d) => typeof d === 'number' && Number.isFinite(d));
    if (!valid) throw new Error('invalid profile');
    return profile;
  } catch (err) {
    try { localStorage.removeItem(STORAGE_PROFILE); } catch (e) { /* ignore */ }
    return null;
  }
}

function loadHistory() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_HISTORY);
  } catch (err) {
    return [];
  }
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && typeof item.at === 'number' && typeof item.similarityPct === 'number')
      .slice(0, HISTORY_LIMIT);
  } catch (err) {
    return [];
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    notice('Could not save to localStorage.');
    return false;
  }
}

// ---------- Boot ----------

function init() {
  cacheDom();
  state.profile = loadProfile();
  state.history = loadHistory();
  if (state.profile) {
    state.passphrase = state.profile.passphrase;
    state.view = 'verify';
  }
  dom.passphrase.value = state.passphrase;
  bindEvents();
  exposeDebugHook();
  render();
  if (state.profile) notice('Profile loaded');
}

function cacheDom() {
  const ids = [
    'tab-enroll', 'tab-verify', 'passphrase', 'passphrase-hint',
    'panel-enroll', 'panel-verify', 'form-enroll', 'form-verify', 'enroll-input', 'verify-input',
    'enroll-pips', 'run-label', 'enroll-error', 'verify-error',
    're-enroll-warning', 'profile-status', 'verify-hint', 'verify-btn',
    'tolerance', 'tolerance-output', 'notice',
    'verdict', 'verdict-label', 'verdict-badge', 'verdict-score', 'score-value', 'verdict-detail',
    'bars', 'bars-empty', 'history-list', 'history-empty', 'clear-input', 'reset-profile',
  ];
  for (const id of ids) {
    const key = id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    dom[key] = document.getElementById(id);
  }
}

function exposeDebugHook() {
  window.CadenceLock = Object.freeze({
    getIntervals,
    intervalScore,
    scoreAttempt,
    getState: () => ({
      view: state.view,
      mode: state.mode,
      toleranceMs: state.toleranceMs,
      passphrase: state.passphrase,
      profile: state.profile ? { ...state.profile, avgDeltas: [...state.profile.avgDeltas] } : null,
      history: state.history.map((item) => ({ ...item })),
      enrollRuns: state.enrollRuns.map((run) => [...run]),
      keyTimes: [...state.keyTimes],
      lastAttempt: state.lastAttempt ? { ...state.lastAttempt } : null,
    }),
  });
}

// ---------- Events ----------

function bindEvents() {
  dom.tabEnroll.addEventListener('click', () => switchView('enroll'));
  dom.tabVerify.addEventListener('click', () => switchView('verify'));
  dom.tabEnroll.addEventListener('keydown', onTabKeyDown);
  dom.tabVerify.addEventListener('keydown', onTabKeyDown);

  for (const input of [dom.enrollInput, dom.verifyInput]) {
    input.addEventListener('keydown', onKeyDown);
    input.addEventListener('input', onInputEvent);
    input.addEventListener('paste', onPasteBlocked);
    input.addEventListener('drop', onDropBlocked);
  }

  dom.formEnroll.addEventListener('submit', (e) => { e.preventDefault(); recordEnrollRun(); });
  dom.formVerify.addEventListener('submit', (e) => { e.preventDefault(); verifyAttempt(); });

  dom.passphrase.addEventListener('input', onPassphraseChanged);
  dom.passphrase.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); activeInput().focus(); }
  });

  dom.tolerance.addEventListener('input', onToleranceChanged);
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }

  dom.clearInput.addEventListener('click', clearActiveInput);
  dom.resetProfile.addEventListener('click', resetProfile);

  window.addEventListener('pagehide', () => clearPendingClear());
}

function onTabKeyDown(e) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const next = state.view === 'enroll' ? 'verify' : 'enroll';
  switchView(next);
  (next === 'enroll' ? dom.tabEnroll : dom.tabVerify).focus();
}

// ---------- Key capture state machine ----------

function onKeyDown(e) {
  const input = e.currentTarget;
  if (input !== activeInput()) return;

  beginFreshInput(input);

  // 1. Backspace: mutate value and keyTimes together, deterministically.
  if (e.key === 'Backspace') {
    e.preventDefault();
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    let caret = start;
    if (start !== end) {
      state.keyTimes.splice(start, end - start);
      input.value = input.value.slice(0, start) + input.value.slice(end);
    } else if (start > 0) {
      state.keyTimes.splice(start - 1, 1);
      input.value = input.value.slice(0, start - 1) + input.value.slice(start);
      caret = start - 1;
    }
    input.setSelectionRange(caret, caret);
    if (input.value.length === 0) state.keyTimes.length = 0;
    onTextChanged(input);
    return;
  }

  // 2. Modifiers, arrows, function keys: never push a timestamp.
  if (MODIFIER_KEYS.has(e.key) || (e.key.length !== 1 && e.key !== 'Enter')) return;

  // 3. Held keys never add text or timestamps.
  if (e.repeat) {
    e.preventDefault();
    return;
  }

  // 4. Copy / select shortcuts stay native; paste is blocked separately.
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  // 5. Enter submits the current mode.
  if (e.key === 'Enter') {
    e.preventDefault();
    submitCurrent();
    return;
  }

  // 6. Printable key: insert text and its timestamp at the caret.
  e.preventDefault();
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  if (end > start) state.keyTimes.splice(start, end - start);
  input.value = input.value.slice(0, start) + e.key + input.value.slice(end);
  state.keyTimes.splice(start, 0, performance.now());
  input.setSelectionRange(start + 1, start + 1);
  onTextChanged(input);
}

function onInputEvent(e) {
  const input = e.currentTarget;
  // Safety net for IME, autofill and Delete: never let keyTimes outgrow the text.
  if (state.keyTimes.length !== input.value.length) {
    state.keyTimes.length = Math.min(state.keyTimes.length, input.value.length);
  }
  onTextChanged(input);
}

function onPasteBlocked(e) {
  e.preventDefault();
  notice('Paste is blocked — type the passphrase.');
}

function onDropBlocked(e) {
  e.preventDefault();
  notice('Drop is blocked — type the passphrase.');
}

function onTextChanged(input) {
  if (input === dom.verifyInput && state.profile) renderBars();
}

// ---------- Enrollment ----------

function recordEnrollRun() {
  const input = dom.enrollInput;
  setEnrollError('');

  if (state.passphrase.length < 2) {
    setEnrollError('Set a passphrase of at least 2 characters first.');
    return;
  }
  if (input.value.length === 0) {
    setEnrollError('Type the passphrase first.');
    return;
  }
  if (input.value !== state.passphrase) {
    setEnrollError('That does not match the passphrase — input cleared, try again.');
    resetActiveInput();
    return;
  }
  if (state.keyTimes.length !== state.passphrase.length) {
    setEnrollError('Timing capture is out of sync — clear the field and retype.');
    resetActiveInput();
    return;
  }

  state.enrollRuns.push(getIntervals(state.keyTimes));
  resetActiveInput();

  if (state.enrollRuns.length >= RUNS_REQUIRED) {
    finishEnrollment();
  } else {
    renderEnroll();
    notice(`Run ${state.enrollRuns.length} of ${RUNS_REQUIRED} recorded.`);
  }
}

function finishEnrollment() {
  const runs = state.enrollRuns.slice(0, RUNS_REQUIRED);
  const intervalCount = runs[0].length;
  const avgDeltas = [];
  for (let i = 0; i < intervalCount; i++) {
    let sum = 0;
    for (const run of runs) sum += run[i];
    avgDeltas.push(sum / runs.length);
  }

  state.profile = {
    passphrase: state.passphrase,
    avgDeltas,
    runs: RUNS_REQUIRED,
    createdAt: Date.now(),
    mode: state.mode,
  };
  saveJSON(STORAGE_PROFILE, state.profile);

  switchView('verify');
  notice('Profile saved · 3 runs');
}

// ---------- Verification ----------

function verifyAttempt() {
  const input = dom.verifyInput;
  const profile = state.profile;
  setVerifyError('');

  if (!profile) {
    setVerifyError('No profile yet — enroll your rhythm first.');
    return;
  }
  if (input.value.length === 0) {
    setVerifyError('Type the passphrase first.');
    return;
  }

  const actualDeltas = getIntervals(state.keyTimes);
  const passphraseOk = input.value === profile.passphrase;
  let scored = { perInterval: [], similarityPct: 0, passed: false };

  if (passphraseOk) {
    if (actualDeltas.length < 1) {
      setVerifyError('Type at least two characters so there is a rhythm to score.');
      return;
    }
    scored = scoreAttempt(actualDeltas, profile.avgDeltas, { toleranceMs: state.toleranceMs, mode: state.mode });
  }

  const passed = passphraseOk && scored.passed;
  state.lastAttempt = {
    actualDeltas,
    passphraseOk,
    toleranceMs: state.toleranceMs,
    mode: state.mode,
    perInterval: scored.perInterval,
    similarityPct: scored.similarityPct,
    passed,
  };

  state.history.unshift({
    at: Date.now(),
    mode: state.mode,
    toleranceMs: state.toleranceMs,
    similarityPct: scored.similarityPct,
    passed,
    passphraseOk,
  });
  state.history = state.history.slice(0, HISTORY_LIMIT);
  saveJSON(STORAGE_HISTORY, state.history);

  renderAttempt();
  renderHistory();
  scheduleClear(input);
}

function scheduleClear(input) {
  clearPendingClear();
  state.clearTimer = window.setTimeout(() => {
    state.clearTimer = 0;
    input.value = '';
    state.keyTimes = [];
    renderBars();
  }, CLEAR_DELAY_MS);
}

function clearPendingClear() {
  if (state.clearTimer) {
    clearTimeout(state.clearTimer);
    state.clearTimer = 0;
  }
}

function beginFreshInput(input) {
  if (state.clearTimer) {
    clearPendingClear();
    input.value = '';
    state.keyTimes = [];
  }
  if (state.lastAttempt) {
    state.lastAttempt = null;
    renderAttempt();
    renderBars();
  }
}

// ---------- Live re-scoring ----------

function onToleranceChanged(e) {
  state.toleranceMs = Number(e.currentTarget.value);
  dom.toleranceOutput.textContent = `${state.toleranceMs} ms`;
  rescoreLastAttempt();
}

function setMode(mode) {
  if (mode !== 'strict' && mode !== 'normalized') return;
  state.mode = mode;
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === state.mode));
  }
  rescoreLastAttempt();
}

function rescoreLastAttempt() {
  const attempt = state.lastAttempt;
  if (attempt && attempt.passphraseOk && state.profile) {
    const scored = scoreAttempt(attempt.actualDeltas, state.profile.avgDeltas, {
      toleranceMs: state.toleranceMs,
      mode: state.mode,
    });
    state.lastAttempt = {
      ...attempt,
      ...scored,
      toleranceMs: state.toleranceMs,
      mode: state.mode,
      passed: scored.passed,
    };
    renderAttempt();
    renderBars();
  } else {
    renderAttempt();
  }
}

// ---------- View / input helpers ----------

function activeInput() {
  return state.view === 'enroll' ? dom.enrollInput : dom.verifyInput;
}

function switchView(view) {
  if (view === state.view) return;
  state.view = view;
  state.keyTimes = [];
  state.lastAttempt = null;
  clearPendingClear();
  dom.enrollInput.value = '';
  dom.verifyInput.value = '';
  setEnrollError('');
  setVerifyError('');
  if (view === 'enroll' && state.profile && state.enrollRuns.length >= RUNS_REQUIRED) {
    state.enrollRuns = [];
  }
  render();
}

function resetActiveInput() {
  const input = activeInput();
  input.value = '';
  state.keyTimes = [];
  clearPendingClear();
  onTextChanged(input);
}

function clearActiveInput() {
  resetActiveInput();
  setEnrollError('');
  setVerifyError('');
}

function onPassphraseChanged(e) {
  state.passphrase = e.currentTarget.value;
  state.enrollRuns = [];
  state.lastAttempt = null;
  clearPendingClear();
  dom.enrollInput.value = '';
  dom.verifyInput.value = '';
  state.keyTimes = [];
  setEnrollError('');
  setVerifyError('');
  render();
}

function resetProfile() {
  state.profile = null;
  state.enrollRuns = [];
  state.lastAttempt = null;
  state.keyTimes = [];
  clearPendingClear();
  try { localStorage.removeItem(STORAGE_PROFILE); } catch (err) { /* ignore */ }
  state.view = 'enroll';
  dom.enrollInput.value = '';
  dom.verifyInput.value = '';
  render();
  notice('Profile cleared.');
}

function submitCurrent() {
  if (state.view === 'enroll') recordEnrollRun();
  else verifyAttempt();
}

// ---------- Rendering ----------

function render() {
  renderTabs();
  renderEnroll();
  renderVerify();
  renderControls();
  renderAttempt();
  renderBars();
  renderHistory();
}

function renderTabs() {
  const enrollActive = state.view === 'enroll';
  dom.tabEnroll.setAttribute('aria-selected', String(enrollActive));
  dom.tabVerify.setAttribute('aria-selected', String(!enrollActive));
  dom.tabEnroll.tabIndex = enrollActive ? 0 : -1;
  dom.tabVerify.tabIndex = enrollActive ? -1 : 0;
  dom.tabEnroll.textContent = state.profile ? 'Re-enroll' : 'Enroll';
  dom.panelEnroll.hidden = !enrollActive;
  dom.panelVerify.hidden = enrollActive;
}

function renderEnroll() {
  const count = state.enrollRuns.length;
  dom.runLabel.textContent = `Run ${count} / ${RUNS_REQUIRED}`;
  dom.enrollPips.setAttribute('aria-label', `Runs recorded: ${count} of ${RUNS_REQUIRED}`);
  dom.enrollPips.querySelectorAll('.pip').forEach((pip, i) => {
    pip.classList.toggle('is-filled', i < count);
  });
  dom.reEnrollWarning.hidden = !state.profile;
}

function renderVerify() {
  const profile = state.profile;
  dom.profileStatus.textContent = profile
    ? `Profile loaded · ${profile.runs ?? RUNS_REQUIRED} runs · ${new Date(profile.createdAt).toLocaleDateString()}`
    : 'No profile yet. Enroll your rhythm first.';
  dom.passphraseHint.textContent = profile
    ? 'Edit it to start a new enrollment.'
    : 'Edit it, then type it three times to enroll.';
  dom.verifyHint.textContent = profile
    ? `Passphrase: ${profile.passphrase}`
    : 'Enroll first to set a passphrase.';
  dom.verifyInput.disabled = !profile;
  dom.verifyBtn.disabled = !profile;
  if (!profile) dom.verifyInput.placeholder = 'Enroll a profile first';
}

function renderControls() {
  dom.tolerance.value = String(state.toleranceMs);
  dom.toleranceOutput.textContent = `${state.toleranceMs} ms`;
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === state.mode));
  }
}

function renderAttempt() {
  const attempt = state.lastAttempt;
  let verdict = 'idle';
  let label = 'Awaiting attempt';
  let detail = '';
  let score = '--';
  let badge = `${state.mode === 'strict' ? 'STRICT' : 'NORMALIZED'} · ${state.toleranceMs} MS`;

  if (attempt) {
    score = String(attempt.similarityPct);
    badge = `${attempt.mode === 'strict' ? 'STRICT' : 'NORMALIZED'} · ${attempt.toleranceMs} MS`;
    if (!attempt.passphraseOk) {
      verdict = 'mismatch';
      label = 'Passphrase mismatch';
      detail = 'The typed text does not match the enrolled passphrase.';
    } else if (attempt.passed) {
      verdict = 'pass';
      label = 'Unlocked';
      detail = `Rhythm match ${attempt.similarityPct}% · pass mark ${PASS_MARK}%.`;
    } else {
      verdict = 'deny';
      label = 'Access denied';
      detail = `Rhythm off by ${Math.max(0, 100 - attempt.similarityPct)} points · need ${PASS_MARK}%.`;
    }
  }

  dom.verdict.dataset.verdict = verdict;
  dom.verdictLabel.textContent = label;
  dom.verdictBadge.textContent = badge;
  dom.scoreValue.textContent = score;
  dom.verdictDetail.textContent = detail;
}

function currentBars() {
  if (state.lastAttempt) return state.lastAttempt.perInterval;
  if (state.view === 'verify' && state.profile && state.keyTimes.length > 1) {
    const deltas = getIntervals(state.keyTimes);
    const count = Math.min(deltas.length, state.profile.avgDeltas.length);
    if (count > 0) {
      const scored = scoreAttempt(deltas.slice(0, count), state.profile.avgDeltas.slice(0, count), {
        toleranceMs: state.toleranceMs,
        mode: state.mode,
      });
      return scored.perInterval;
    }
  }
  return [];
}

function renderBars() {
  const rows = currentBars();
  dom.bars.textContent = '';
  dom.barsEmpty.hidden = rows.length > 0;
  if (rows.length === 0) return;

  const scale = Math.max(
    state.toleranceMs,
    ...rows.flatMap((row) => [row.expected, row.actual]),
  ) * 1.2 || 1;

  const fragment = document.createDocumentFragment();
  rows.forEach((row, i) => {
    const score = row.score;
    const rowState = score >= BAR_OK ? 'ok' : score > 0 ? 'warn' : 'miss';
    const item = document.createElement('li');
    item.className = 'bar-row';
    item.dataset.state = rowState;
    item.setAttribute('aria-label', `Interval ${i + 1} to ${i + 2}: expected ${Math.round(row.expected)} milliseconds, actual ${Math.round(row.actual)} milliseconds, match ${Math.round(score * 100)} percent`);

    const label = document.createElement('span');
    label.className = 'bar-label';
    label.textContent = `${i + 1}→${i + 2}`;

    const track = document.createElement('span');
    track.className = 'bar-track';
    track.setAttribute('aria-hidden', 'true');
    const expected = document.createElement('span');
    expected.className = 'bar-expected';
    expected.style.width = `${barWidth(row.expected, scale)}%`;
    const actual = document.createElement('span');
    actual.className = 'bar-actual';
    actual.style.width = `${barWidth(row.actual, scale)}%`;
    track.append(expected, actual);

    const ms = document.createElement('span');
    ms.className = 'bar-ms';
    ms.textContent = `${Math.round(row.expected)}/${Math.round(row.actual)}`;

    const scoreText = document.createElement('span');
    scoreText.className = 'bar-score';
    scoreText.textContent = `${Math.round(score * 100)}%`;

    item.append(label, track, ms, scoreText);
    fragment.append(item);
  });
  dom.bars.append(fragment);
}

function barWidth(ms, scale) {
  return Math.min(100, Math.max(0, (ms / scale) * 100)).toFixed(2);
}

function renderHistory() {
  dom.historyList.textContent = '';
  dom.historyEmpty.hidden = state.history.length > 0;

  const fragment = document.createDocumentFragment();
  for (const item of state.history) {
    const row = document.createElement('li');
    row.className = 'history-row';

    const time = document.createElement('span');
    time.className = 'history-time';
    time.textContent = formatTime(item.at);

    const mode = document.createElement('span');
    mode.className = 'history-mode';
    mode.textContent = item.mode === 'normalized' ? 'NORM' : 'STRICT';

    const tolerance = document.createElement('span');
    tolerance.className = 'history-tol';
    tolerance.textContent = `${item.toleranceMs} ms`;

    const score = document.createElement('span');
    score.className = 'history-score';
    score.textContent = `${item.similarityPct}%`;

    const pill = document.createElement('span');
    pill.className = `pill ${item.passed ? 'is-pass' : 'is-fail'}`;
    pill.textContent = item.passed ? 'Unlocked' : 'Denied';

    row.append(time, mode, tolerance, score, pill);
    fragment.append(row);
  }
  dom.historyList.append(fragment);
}

function formatTime(at) {
  const date = new Date(at);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function notice(message) {
  dom.notice.textContent = message;
}

function setEnrollError(message) {
  dom.enrollError.textContent = message;
}

function setVerifyError(message) {
  dom.verifyError.textContent = message;
}

init();
