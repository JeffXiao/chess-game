# Chess

Play White against the computer. The board and the rules are the same at
every level — only the computer's thinking changes:

- **Easy** — looks 1 move ahead, often picks a weaker move on purpose
- **Medium** — looks 2 moves ahead, rarely slips
- **Hard** — looks 3 moves ahead
- **Expert** — looks 4 moves ahead, no intentional mistakes

Full rules: castling, en passant, promotion (with a piece chooser),
check, checkmate, stalemate, threefold repetition, the fifty-move rule
and insufficient-material draws. Also: per-side clocks, captured-pieces
rows next to each side — the computer's above the Computer bar, yours
below the You bar — each with its material lead, New game, Undo (a full round),
Hint (your next best move as White — never the computer's), Flip board,
Reset with an in-page confirmation, a globe menu for English / 中文
(remembered across visits), drag-and-drop and click-to-move, piece-name
popups on hover, and sound with mute. The board is flat 2D only — the
3D / 2D view toggle was removed on Dec 4, 2026.

Live site: https://jeffxiao.github.io/chess-game/

Open `index.html` in a browser, or serve the folder (`python3 -m http.server`)
and open it — there is no build step and no server component.

## Run locally

Prerequisites: Python 3 (for the static server) and Node.js 20+
(for the tests). The game itself has no build step and no runtime
dependencies.

```sh
# From the repo root. ES modules are blocked from file:// by the
# browser, so serve the folder — do not double-click index.html:
python3 -m http.server 8901
# then open http://127.0.0.1:8901/index.html
```

The tests live in `tests/` and are the only thing that needs
installing (test-only dependency: `playwright-core 1.65.2`, pinned
in `tests/package.json` / `tests/package-lock.json`):

```sh
cd tests
npm install          # once; installs playwright-core 1.65.2
npm run test:unit    # engine + state tests (node:test, no browser)
npm run test         # unit tests, then the Playwright harness
```

The harness needs the repo root served (see above) and `CHESS_URL`
pointed at it — see "Tests" below. The browser binary is
Playwright's cached Chromium
(`~/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome`);
override it with `PLAYWRIGHT_CHROMIUM_PATH` if yours lives
elsewhere. Results at the last full run (Dec 5, 2026):
**71 unit tests passing**, **17/17 harness checks passing**.

## Layout

The code follows the web-development skill (`js/`, `css/`, `assets/` split
by kind; ES modules split by concern; one frozen config; one state owner):

| Path | What it is |
| --- | --- |
| `index.html` | Structure only. Links `css/game.css`, loads `js/main.js` as a module. |
| `css/game.css` | All styling, including the light/dark palettes. |
| `assets/icons/sprite.svg` | One `<symbol>` per icon (globe, reset, undo, hint, flip, new, sound-on, sound-off), `viewBox="0 0 24 24"`, `fill="currentColor"`, referenced with `<use>`. |
| `js/config.js` | The one frozen `CONFIG`: every magic number, named (search caps, levels, timing, drag threshold, sound frequencies, storage key). |
| `js/engine.js` | The pure chess engine — move generation, rules, evaluation, negamax + alpha-beta + quiescence search, difficulty levels, hint search, SAN. No DOM, no randomness except the injected `randomFn` of `chooseComputerMove`. |
| `js/i18n.js` | English / Chinese strings, piece names and glyphs. |
| `js/audio.js` | `AudioPlayer`: tiny WebAudio blips, no audio files. |
| `js/state.js` | `ChessGame`, the one state owner: every action (new game, move, undo, hint, reset, language, flip, sound) goes through it, with one `isInputBlocked()` guard and `subscribe()` as the single render entry point. |
| `js/drag.js` | `DragController`: an explicit state machine (`idle → pending → dragging → dropped/cancelled`). A finished drag consumes the click that follows it synchronously — never a flag cleared by a timer. |
| `js/view.js` | Rendering only: surgical updates, DOM built with `createElement`/`textContent`, never `innerHTML` with dynamic content. |
| `js/main.js` | Wiring: one delegated listener per container, then the game starts. |
| `tests/` | Unit tests + Playwright harness (see below). Test-only; never shipped. |

The Muse artifact of the same game stays a single file (the artifact
runtime refuses local module scripts), so the artifact and this repo
are the same game in two packagings: split the artifact's script by
concern and you get these modules. Behaviour, wording, sounds and
layout are identical; two deliberate fixes were made while splitting
(see "Decisions" below).

## Tests

```sh
cd tests
npm install          # installs playwright-core 1.65.2 (pinned; see package-lock.json)
npm run test:unit    # engine + state tests (node:test, no browser)
npm run test         # unit tests, then the Playwright harness below
```

The harness (`tests/harness.mjs`) needs the repo root served and
`CHESS_URL` pointed at it:

```sh
# from the repo root:
python3 -m http.server 8901
# from tests/:
CHESS_URL=http://127.0.0.1:8901/index.html npm run test:harness
```

It drives the served page for real: a fresh game at each difficulty,
Hint, Undo, drag-and-drop, Reset (No leaves the game, Yes restarts it),
language switch, Flip, a check that no 3D view button exists, and a
narrow-phone overflow check — with zero console errors and zero failed
requests.

Results at the last full run (Dec 5, 2026): **71 unit tests passing**
(60 engine + 11 state), **17/17 harness checks passing**.

The checkmate path is covered at state level (`tests/state.test.mjs`,
Fool's mate played move by move, ending with the "computer wins"
banner, plus undo reopening the game): a scripted mate cannot be
driven live because the computer chooses its own replies — after 1. f3
it plays Nc6, not e5, and with the e7 pawn still home the queen's
diagonal to h4 stays blocked, so Qh4# is not available. The engine
tests prove the mate itself (Fool's mate and Scholar's mate).

## Debug

### Debugging the logic locally (no browser)

The engine is a pure module — no DOM, no randomness except the
injected `randomFn` of `chooseComputerMove` — so most bugs can be
reproduced in Node without opening the game at all:

```sh
cd tests
# Run one named test only (node:test --test-name-pattern):
node --test --test-name-pattern="Fool's mate" engine.test.mjs state.test.mjs
# Run the whole unit suite and see every failure with its stack:
npm run test:unit
```

Or poke at the engine directly in a one-liner (from the repo root):

```sh
node --input-type=module -e "import { initialState, legalMoves } from './js/engine.js'; const st = initialState(); console.log('legal moves from start:', legalMoves(st, 'w').length);"
# legal moves from start: 20
```

Useful entry points when tracing a bug: `legalMoves(st, color)` and
`makeMove` / `unmakeMove` in `js/engine.js` (move generation and
rules), `searchRoot` / `chooseComputerMove` in the same file (what
the computer plays and why), and `ChessGame` in `js/state.js` (the
one state owner — every action goes through it, and the computer's
reply timer ids live there, so a stray reply after New game / Undo /
Reset starts in that file).

### Debugging in Chrome DevTools

1. Serve the repo root and open the page
   (`python3 -m http.server 8901`, then
   `http://127.0.0.1:8901/index.html` — see "Run locally").
2. Open DevTools: `F12`, or `Cmd+Option+I` on a Mac.
3. **Sources** — the page loads real ES modules, so each file shows
   up under `localhost:8901` as `js/engine.js`, `js/state.js`,
   `js/view.js`, `js/drag.js`, `js/main.js`, etc. Click a line number
   to set a breakpoint, then play a move: execution pauses there and
   the **Scope** pane shows the local variables (`st`, `m`,
   `game`...). Good first breakpoints: `makeMove` in `engine.js`
   (is the move the player intended?), `chooseComputerMove` in
   `engine.js` (what did the search pick?), `renderCaptured` in
   `view.js` (are the captured rows updating?), and the
   `pointerdown` handler in `drag.js` (is a drag starting at all?).
   Reload the page (`Cmd+R`) to hit a breakpoint again from a fresh
   game — breakpoints survive reloads.
4. **Console** — there is no `window.game` handle: the game state
   lives inside the modules, not on `window`, so inspect state from
   a breakpoint's Scope pane rather than from the console. What the
   console is for here: reading errors (the harness asserts zero
   console errors and zero failed requests on every run), and
   checking the live DOM, e.g.
   `document.querySelectorAll('.sq .piece').length` should be 32 at
   the start of a game, and `document.getElementById('status')`
   shows whose turn it is.
5. **Network** — every request should be a same-origin file
   (`index.html`, `css/game.css`, `js/*.js`,
   `assets/icons/sprite.svg`); the game makes no `fetch`/XHR calls
   and loads nothing external, so any failed request is a real
   problem, not a flaky CDN.
6. **Device toolbar** (the phone icon, or `Cmd+Shift+M`) — set the
   width to 390 px to check the phone layout; the page must not
   scroll sideways (the harness checks this on every run).

If a bug only shows up in the browser and not in the unit tests,
write the failing position down as a test in `tests/state.test.mjs`
first (both sides played move by move — that is how Fool's mate is
covered), then fix the code until the suite is green again.

## Decisions made while splitting

- **Mistake pool now enforces its 300cp cap.** The original code's
  comment said Medium should only reach for moves "within 300cp of
  the best", but the code never enforced it. The rebuild filters the
  pool to moves within `CONFIG.MISTAKE_POOL_MAX_CP` (300) of the best;
  if only the best move qualifies, it plays the best.
- **Stale computer timers are cancelled and guarded.** The original
  scheduled the computer's reply with nested `setTimeout`s and never
  cancelled them. Hitting New game, Undo or Reset inside the ~380 ms
  thinking pause left a timer that later played a move on the new
  position — as the side to move, i.e. a move the player never made.
  Now `ChessGame` tracks the timer ids, cancels them on new game /
  undo / reset, and a timer that does fire checks `!over &&
  turn === "b"` before playing. Undo and Reset also stop a computer
  reply still waiting, instead of refusing while it thinks.
- **The 3D view toggle was removed (Dec 4, 2026).** Jeff asked for it
  to go, so the "3D" button, the tilted-board CSS, the view state and
  `applyView`/`toggleView`, the 3D-only `elementFromPoint` branch in
  drag hit-testing, and the `view3d`/`view2d` strings are all gone;
  the board is flat 2D only and drag hit-testing is plain rectangle
  maths again. (History: the split first wired the toggle only
  through the language path, so tapping 3D flipped the state and
  nothing on screen changed — the served-build harness caught it
  then; the toggle itself is now removed outright.)
- **Captured rows sit next to their own side (Dec 4, 2026).**
  Jeff asked for the "Captured by computer" row to move above the
  Computer bar — easier to view at a glance. The single two-row
  panel below the board was split into two one-row panels: the
  computer's row above the Computer bar, yours below the You bar.
  Element ids, i18n keys and render wiring are unchanged; only the
  markup order and one spacing class (`captured-above`) moved.
- **Captured panels have a pale tan ground (Dec 4, 2026).**
  Jeff could barely see the white pieces on the pale panel, so both
  panels now use `#ecdcbd` in light mode (`#e2cfab` in dark mode),
  with a softened matching border and dark-brown labels, "None yet"
  text and material scores; the white glyphs keep their dark
  outline shadow and the black glyphs get only a faint pale
  shadow. Two earlier tries were too dark: dark wood-brown
  `#54432e` (pushed as `19b4e70c`, then superseded) and tan brown
  `#cfa873` (never pushed). CSS only — no markup or game logic
  changed.
- **Clock ticks notify as `"clock"`.** A full render every second
  would dismiss the piece-name tooltip; ticks refresh the clock
  readouts only.
- **No test exposes real personal data.** Fixtures use test positions
  only; the one stored preference is the language code, validated
  against the language tables.

## Security review (Dec 4, 2026)

Walked against the skill's checklist; findings:

- **Inputs from outside the app: none.** The game takes no file
  uploads, no URL parameters and no user text. The only persisted
  input is the language code in `localStorage` (`chess-lang`),
  validated against the `I18N` tables with an English fallback, and
  read/written inside `try/catch` (private mode just doesn't stick).
- **Bound work:** engine search depth is capped by level (max 4) plus
  a quiescence ply cap of 6 (`CONFIG.QSEARCH_MAX_PLY`); the hint
  search runs at depth 3 (`CONFIG.HINT_DEPTH`). No user-controlled
  size drives a loop, a solve or a render.
- **No injection paths:** no `innerHTML`, `eval`/`Function`,
  `document.write` or dynamic URLs anywhere in the shipped code
  (verified by grep). All dynamic DOM is built with
  `createElement`/`textContent`; SAN strings and piece glyphs are
  generated from the engine's own constants, never parsed as markup.
  The only `style.setProperty` uses are the drag ghost's and the
  tooltip's genuinely dynamic coordinates.
- **No network:** the game makes no `fetch`/XHR calls and loads no
  external resources — the icon sprite is a same-origin relative
  file. It works fully offline once served.
- **No secrets** in source, tests or committed files (verified by
  grep). No API keys, tokens or passwords exist anywhere in the repo.
- **Dependencies:** the game itself has **zero runtime dependencies**.
  The only dependency is test-only: `playwright-core 1.65.2`, pinned
  exactly in `tests/package.json` with `tests/package-lock.json`
  recording its URL and integrity hash. It is never shipped.
- **Local artifacts:** `.gitignore` covers `node_modules/`,
  `tests/node_modules/`, `.DS_Store` and `*.log`. Nothing else local
  is generated by the game (no `dist/`, no build output).
- **External review:** none requested for this change; the change is a
  refactor of an existing game with no new network, storage or
  permission surface. Offered as an option if Jeff wants one.

## Browser support

Baseline, widely available web platform only: ES modules, `class`,
`Set`/`Map`, `localStorage`, WebAudio, CSS grid, custom properties
and `prefers-reduced-motion`. No Baseline-new feature is used, so no
fallback or polyfill is needed; the game also works from `file://`
only if served over HTTP(S) — ES modules are blocked from `file://`
by the browser, so serve the folder (see above) rather than
double-clicking `index.html`. (`elementFromPoint` was used only by
the removed 3D drag hit-testing, so it is no longer needed.)

### Modern Web Guidance

I read the local Modern Web Guidance guides for this game's UI
patterns (`dialog`, `light-dismiss-a-dialog`, `menu`,
`interest-triggered-tooltips`, `drag`) before splitting, and checked
the code against them:

- `dialog`: Rule 1 says a confirmation like Reset belongs in a native
  `<dialog>` opened with `showModal()`. **Not applied in this
  refactor, deliberately:** converting the overlay would change
  behaviour (native `Esc` dismissal, focus containment, focus
  return), and this rebuild was scoped to a behaviour-preserving
  split. Recorded as a follow-up: convert the Reset confirmation (and
  the promotion chooser) to `<dialog>`. The guide's `closedby="any"`
  for light-dismiss has limited availability and mandates a
  click-outside fallback — which is exactly what the current overlay
  already implements, so the outcome is the same today.
- `menu`: the modern pattern is `focusgroup` + command invokers,
  which are too new to rely on; the game's `role="menu"` /
  `menuitemradio` list with `aria-checked`, outside-click and `Esc`
  close is the guide's fallback shape, so it stays.
- `interest-triggered-tooltips`: the guide recommends
  `popover="hint"`, which cannot follow the pointer — the piece-name
  popup is positioned at the pointer by design, so it stays a
  positioned element with `pointer-events: none`.
- `drag`: the game already follows the guide — primary button only,
  a movement threshold before dragging starts (7 px, kept from the
  original rather than the guide's ~4 px), and document-level
  `pointermove`/`pointerup`/`pointercancel` listeners, which the
  guide names as the fallback for elements that may re-render.

Net: no guide changed the delivered code in this refactor, and the
one pattern that would (`dialog`) is recorded above as a follow-up
rather than silently ignored.
