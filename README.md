# CadenceLock (Lite) — Script Wars 2026 · Task 01

A keystroke-rhythm authenticator: enroll your typing cadence three times, then unlock only when both the passphrase **and** its inter-key timing match. **Live demo:** https://rantax-shavesh.github.io/scriptwars-01-cadence-lock/ · Built with pure HTML, CSS and JavaScript — no libraries, no frameworks, no build step.

![CadenceLock main view: unlocked verdict, cadence bars and attempt history](screenshots/desktop.png)

## What it does

- **Enrollment** — type a passphrase (default `script wars 2026`, editable) three consecutive times; the app averages the inter-key latencies into a profile stored in `localStorage` under `cadencelock.profile.v1`.
- **Verification** — a live attempt is compared against the stored profile with `scoreAttempt()`, and access is granted only when the passphrase matches exactly and the similarity is at least `PASS_MARK = 70`%.
- **Tolerance slider** — 50–400 ms, step 10, default 150 ms; every change re-scores the last attempt live (verdict and bars update, no duplicate history entry).
- **Cadence bars** — one row per interval (`1→2`, `2→3`, …) with a dashed *expected* ghost bar, a filled *actual* bar, both millisecond values and the per-interval match %. Rows are coloured `ok` / `warn` / `miss` via `data-state` and the `--ok`, `--warn`, `--miss` custom properties.
- **Strict input hygiene** — paste and drop are blocked on both inputs, `event.repeat` is ignored, and Backspace keeps the timestamp array in lockstep with the text.
- **Two scoring modes** — *Strict ms* compares intervals one-to-one; *Normalized* scales out overall tempo first.
- **Attempt history** — the last 5 attempts (newest first, persisted in `cadencelock.history.v1`) with time, mode, tolerance, score and an Unlocked/Denied pill.
- **Accessible feedback** — the verdict plate carries a big numeric percentage and an `aria-live="assertive"` status line; all controls are labelled and keyboard-operable.

## How it works

The app is a single state object in `app.js`:

```js
const state = {
  view: 'enroll',        // or 'verify'
  mode: 'strict',        // or 'normalized'
  passphrase: 'script wars 2026',
  profile: null,         // { passphrase, avgDeltas, runs: 3, createdAt, mode }
  history: [],           // { at, mode, toleranceMs, similarityPct, passed, passphraseOk }
  enrollRuns: [],        // three arrays of inter-key deltas
  keyTimes: [],          // performance.now() per character of the active input
  toleranceMs: 150,
  lastAttempt: null,     // last scored attempt, kept for live re-scoring
  clearTimer: 0,
};
```

`onKeyDown(e)` is the capture state machine: it maintains the invariant `keyTimes.length === input.value.length` by handling Backspace synchronously (`e.preventDefault()`, splice the selection or the character before the caret, mutate `input.value` in the same handler), skipping `MODIFIER_KEYS`, ignoring `e.repeat`, and inserting each printable character together with `performance.now()`. `onInputEvent(e)` is the safety net for IME/autofill/Delete. `recordEnrollRun()` validates the run, `finishEnrollment()` averages the three runs and saves the profile, while `verifyAttempt()` scores an attempt, writes history and schedules the input clear. `render()` fans out to `renderTabs`, `renderEnroll`, `renderVerify`, `renderControls`, `renderAttempt`, `renderBars` and `renderHistory`. The pure helpers are exposed read-only as `window.CadenceLock = { getIntervals, intervalScore, scoreAttempt, getState }`.

## Answers to the brief's questions

### Q1

> If I type 5 letters, hit Backspace twice, and then hold Shift for a capital letter, how does your keydown handler keep the timestamps synced with the actual text? Show me where you handle that in your code.

The invariant is `keyTimes.length === input.value.length`, enforced by `onKeyDown(e)` in `app.js`. After 5 letters, each printable keydown has run its insert branch, so `keyTimes` holds 5 `performance.now()` entries. **Backspace is handled first**, before any other key logic: it calls `e.preventDefault()`, reads `selectionStart`/`selectionEnd`, splices the selected range (or one entry before the caret) out of `state.keyTimes`, mutates `input.value` by the same amount in the same handler, moves the caret and empties `keyTimes` if the value is empty. Because the browser's native deletion is cancelled there is no race between the text and the array — two presses leave 3 entries for 3 characters. Holding **Shift** fires keydowns whose `e.key` is in `MODIFIER_KEYS`, so the handler returns early and pushes nothing. The capital **D** is an ordinary printable keydown (`e.repeat` is false): it splices at the caret and inserts `performance.now()`, leaving 4 entries for `"helD"`. If anything changes the value behind our back (IME, autofill, Delete), `onInputEvent(e)` reconciles with `state.keyTimes.length = Math.min(state.keyTimes.length, input.value.length)`, and repeated keys are stopped in the `e.repeat` branch with `e.preventDefault()`.

### Q2

> Open your scoring function. If the saved gap between two keys is 200ms and I type it in 300ms, what exact score does your code give me, and what changes when I drag the tolerance slider?

`intervalScore(expected, actual, toleranceMs)` returns `Math.max(0, 1 - Math.abs(actual - expected) / toleranceMs)`. The difference is `|300 − 200| = 100 ms`, so with the default `TOLERANCE_DEFAULT = 150`: `1 − 100/150 = 0.3333…` → for a single-interval attempt `scoreAttempt()` sets `similarityPct = Math.round(100 × mean(perIntervalScores))` = **33%**. The same formula gives **0%** at T=100, **50%** at T=200 and **75%** at T=400. `PASS_MARK = 70` never moves: dragging the slider calls `onToleranceChanged()`, which updates `state.toleranceMs` and the `<output>` label, then `rescoreLastAttempt()` re-runs `scoreAttempt()` on the stored `lastAttempt.actualDeltas` (verdict and bars update, history is not rewritten). In *Normalized* mode `scoreAttempt()` first computes `scale = Σexpected / Σactual`; for 200 vs 300 that is 200/300, the 300 ms actual becomes 200 ms scaled, the difference is 0 and the score is **100%** regardless of tempo.

## Acceptance checklist

- [x] Enroll a custom passphrase across 3 successful repetitions; profile persisted in `localStorage` (survives reload → boots into Verify with “Profile loaded”).
- [x] Inter-key latencies captured with `performance.now()`; `event.repeat` events ignored.
- [x] Paste blocked in enrollment **and** verification inputs (drop blocked too).
- [x] Backspace and clearing the input keep the timestamp array in sync with the text (no off-by-one).
- [x] Tolerance/threshold slider updates verification strictness live (label shows the value).
- [x] Visual expected-vs-actual cadence bars per interval, coloured by match state.
- [x] Clear, accessible unlocked/denied feedback with a numeric similarity percentage (`aria-live`).
- [x] Responsive and keyboard operable (all controls reachable, Enter submits).
- [x] `OPT` Strict-ms ↔ Normalized-rhythm toggle.
- [x] `OPT` Attempt History of the last 5 attempts, persisted.
- [x] Zero console errors.
- [x] README documents the similarity algorithm, screenshots and both answers.

## Screenshots

| Desktop — pass verdict | Desktop — denied attempt | Mobile 390 × 844 |
|---|---|---|
| ![Pass verdict](screenshots/desktop.png) | ![Denied verdict](screenshots/verify-denied.png) | ![Mobile layout](screenshots/mobile.png) |

## Run locally

No build step, no dependencies:

```powershell
cd scriptwars-01-cadence-lock
python -m http.server 8000
# open http://localhost:8000
```

Or just open `index.html` in a browser. (Served over HTTP is recommended so `localStorage` behaves consistently.)

**Deploy notes:** static GitHub Pages from the repository root of `main`; `.nojekyll` is included and every asset path is relative, so the site works from the `/scriptwars-01-cadence-lock/` subpath. No external fonts, images or network requests at runtime.

## More Script Wars 2026 entries

- [PixelReplay](https://rantax-shavesh.github.io/scriptwars-02-pixel-replay/) - 16×16 pixel studio with time-lapse replay
- [PortalTab (2-Window)](https://rantax-shavesh.github.io/scriptwars-03-portal-tab/) - cross-window physics handoff
- [LogStream 50K (Lite)](https://rantax-shavesh.github.io/scriptwars-04-logstream-50k/) - zero-jank virtualized log terminal
- [GateCraft (Lite)](https://rantax-shavesh.github.io/scriptwars-05-gatecraft/) - tick-based logic simulator
