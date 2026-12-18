# Chess

You play against the computer — and you choose who goes first: a
switch in the top bar offers "You first" (you play White) or
"Computer first" (the computer opens as White and you play Black,
at the bottom). The board and the rules are the same at every
level — only the computer's thinking changes:

- **Easy** — looks 1 move ahead, often picks a weaker move on purpose
- **Medium** — looks 2 moves ahead, rarely slips
- **Hard** — looks 3 moves ahead
- **Expert** — looks 4 moves ahead, no intentional mistakes

Full rules: castling, en passant, promotion (with a piece chooser),
check, checkmate, stalemate, threefold repetition, the fifty-move rule
and insufficient-material draws. Also: per-side clocks, captured-pieces
rows next to each side — the computer's above the Computer bar, yours
below the You bar — each with its material lead and a "None yet"
placeholder until its first capture, Undo, Hint, Flip board, Reset
with an in-page confirmation, a globe menu for English / 中文
(remembered across visits), drag-and-drop and click-to-move,
piece-name popups on hover, and sound with mute. The pieces are
the flat black-and-white Cburnett set Jeff chose (Dec 17, 2026)
— renders of the original vector pieces (the Wikipedia/lichess
set) as transparent PNGs (`assets/*.png`), sized to the set's
own proportions — the king
fills 80% of its square, the queen a touch taller, rook and
pawn the shortest — all standing on one baseline 7% up from
the square's bottom edge, both knights facing left. Every move
ends with a quick bell-like ring — four sine partials around C6 —
with a stronger ring for captures and a chime on top for check and
checkmate. When you checkmate the computer, a gold-framed
celebration card pops over the board (your king, the result in
large type, the level beaten and the game's moves / time / hints)
with confetti falling behind it and a two-second fanfare on top
of the ring; a computer win or a draw keeps the quiet banner only.
The sound and language buttons reuse the Cross Math
game's blue speaker and globe. A fullscreen button beside
them (the Cross Math game's blue expand/collapse glyphs)
widens the column from 620px to 760px, so the board grows —
the real Fullscreen API first, an expanded in-page mode where
the API is denied; the button, Esc, or leaving fullscreen
restores the normal size. The board is flat 2D only — the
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
npm run test:unit    # engine + state + audio tests (node:test, no browser)
npm run test         # unit tests, then the Playwright harness
```

The harness needs the repo root served (see above) and `CHESS_URL`
pointed at it — see "Tests" below. The browser binary is
Playwright's cached Chromium
(`~/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome`);
override it with `PLAYWRIGHT_CHROMIUM_PATH` if yours lives
elsewhere. Results at the last full run (Dec 17, 2026):
**105 unit tests passing**, **34/34 harness checks passing**.

## Layout

The code follows the web-development skill (`js/`, `css/`, `assets/` split
by kind; ES modules split by concern; one frozen config; one state owner):

| Path | What it is |
| --- | --- |
| `index.html` | Structure only. Links `css/game.css`, loads `js/main.js` as a module. |
| `css/game.css` | All styling, including the light/dark palettes. |
| `assets/*.png` | The twelve piece images (`white-*` / `black-*-transparent.png`), renders of the original Cburnett vector pieces (the Wikipedia/lichess set, chosen Dec 17, 2026); both knights face left, never mirrored. Pieces by Colin M.L. Burnett (Cburnett), used under the BSD license, source Wikimedia Commons. Referenced by `view.pieceImg`, the title / label images in `index.html`, and twelve preload links in its head. |
| `js/config.js` | The one frozen `CONFIG`: every magic number, named (search caps, levels, timing, drag threshold, ring sound parameters, storage key). |
| `js/engine.js` | The pure chess engine — move generation, rules, evaluation, negamax + alpha-beta + quiescence search, difficulty levels, hint search, SAN. No DOM, no randomness except the injected `randomFn` of `chooseComputerMove`. |
| `js/i18n.js` | English / Chinese strings, piece names and piece file names. |
| `js/audio.js` | `AudioPlayer`: the quick bell-like ring after a move (four sine partials around C6), built with WebAudio — no audio files — plus the two-second win fanfare (rising C–E–G to a held high C over a full chord) on a player checkmate. |
| `js/state.js` | `ChessGame`, the one state owner: every action (new game, move, undo, hint, reset, language, flip, sound) goes through it, with one `isInputBlocked()` guard and `subscribe()` as the single render entry point. |
| `js/drag.js` | `DragController`: an explicit state machine (`idle → pending → dragging → dropped/cancelled`). A finished drag consumes the click that follows it synchronously — never a flag cleared by a timer. |
| `js/view.js` | Rendering only: surgical updates, DOM built with `createElement`/`textContent`, never `innerHTML` with dynamic content. Also owns `pieceImg` (the piece-image builder), the player/captured labels, and the fullscreen button state (the expanded-fallback flag, toggle/sync and Escape). |
| `js/main.js` | Wiring: one delegated listener per container, then the game starts — plus the fullscreen button click, the `fullscreenchange` sync and the Escape branch (win card first, then the expanded fallback). |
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
npm run test:unit    # engine + state + audio tests (node:test, no browser)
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
language switch, Flip, the who-plays-first switch (Computer first
flips the board and the computer opens, the switch locks once the
game starts, Reset re-enables it, Hint and Undo as Black), the win
celebration overlay (present and hidden by default, with its
buttons labelled, and still hidden after a non-mating line), the
fullscreen button (in the top bar after the language button,
Cross Math styling, labels following the language, widening the
column to 760px on a click and restoring it on a second click,
and the expanded in-page fallback when the API is unavailable
— including Escape collapsing the fallback; native Esc exit is
the browser's own behaviour, and a synthetic Escape does not
exit native fullscreen in headless Chromium, so the harness
does not assert it there), a check that no 3D view button exists, a check that no mode selector, share
button or new-game button exists, the Cburnett piece images (all
32, none broken, with the set's proportions and the shared 7%
baseline checked against each piece's own square), the Cross
Math sound/language buttons (both speaker icons by `aria-pressed`,
the EN code, the blue glyph), the captured trays' "None yet"
placeholder inside the tray, and a narrow-phone overflow check —
with zero console errors and zero failed requests.

Results at the last full run (Dec 17, 2026): **105 unit tests passing**
(60 engine + 37 state + 8 audio), **34/34 harness checks passing**.

The audio tests (`tests/audio.test.mjs`) stub WebAudio and count the
oscillators each move sound builds, so the ring's four partials are
proven without real audio hardware — including that a capture rings
the same four partials stronger, and that muting builds no sound at
all. The win fanfare is proven the same way: 24 oscillators in one
go (4 ring partials + 10 fanfare notes × triangle + sine harmonic),
their frequencies, types and audio-clock start times, and that the
last note stops just past two seconds.

The checkmate path is covered at state level (`tests/state.test.mjs`,
Fool's mate played move by move, ending with the "computer wins"
banner, plus undo reopening the game; Scholar's mate played move by
move, ending with the celebration card up — white king, "Medium"
beaten, "4 moves · 0:00 · 0 hints", 90 confetti pieces — and the
same mate as Black, ending with the black king; plus the dismiss
paths and a language switch while the card is up): a scripted mate
cannot be driven live because the computer chooses its own replies —
after 1. f3 it plays Nc6, not e5, and with the e7 pawn still home the
queen's diagonal to h4 stays blocked, so Qh4# is not available. The
same holds for a player win: the engine never plays the cooperating
replies Scholar's mate needs (at Medium it answers 1. e4 with Nc6,
d5 or Nf6 — never e5 in 10 trials). The engine tests prove the mate
itself (Fool's mate and Scholar's mate).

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
the computer plays and why), `bestHintMove` in the same file (the
hint — it answers for the human's side, whichever colour that is,
and verifies the piece belongs to the human before returning it),
and `ChessGame` in `js/state.js` (the one state owner — every
action goes through it, and the computer's reply timer ids live
there, so a stray reply after New game / Undo / Reset starts in
that file).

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
   `assets/*-transparent.png`); the game makes no `fetch`/XHR calls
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
  cancelled them. Hitting New game or Undo inside the ~380 ms
  thinking pause left a timer that later played a move on the new
  position — as the side to move, i.e. a move the player never made.
  Now `ChessGame` tracks the timer ids, cancels them on new game /
  undo, and a timer that does fire checks `!over &&
  !humanToMove()` before playing. (Reset is the exception: while the
  computer thinks, Reset does nothing at all — the dialog must not
  open on top of a move in flight — so it never needs to cancel.)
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
  Each row is labelled by id (`capturedTopLabel` /
  `capturedBottomLabel`, set by `applyPlayerLabels`), and the
  "None yet" placeholder is a span inside the tray itself.
- **Captured panels have a pale tan ground (Dec 4, 2026).**
  Jeff could barely see the white pieces on the pale panel, so both
  panels now use `#ecdcbd` in light mode (`#e2cfab` in dark mode),
  with a softened matching border and dark-brown labels, "None yet"
  text and material scores; the white pieces carry their dark
  drop-shadow and the black pieces a faint pale one, so both
  colours read. Two earlier tries were too dark: dark wood-brown
  `#54432e` (pushed as `19b4e70c`, then superseded) and tan brown
  `#cfa873` (never pushed). CSS only — no markup or game logic
  changed.
- **Two-player mode and the Share button were removed (Dec 9, 2026).**
  The Dec 7 share + two-player build was never pushed, and the
  artifact — the game Jeff actually plays — never had either, so
  the port drops them outright rather than carrying them forward:
  no mode selector, no Share icon, no toast, no New game icon
  (Reset is the restart), no `setMode`, no two-player strings or
  branches in state, view or the tests. The hint is the human's only
  again (`bestHintMove` answers for the side to move, which is
  always the human's), Undo always takes back a full round, and
  checkmate names you or the computer. Both the unit suite and
  the harness lock the removal in.
- **Checkerboard PNG pieces (Dec 9, 2026).** The board, captured
  trays, drag ghost and promotion chooser all render the same
  twelve black-and-white Staunton photographs cut from a
  checkerboard (`assets/*-transparent.png`), through one
  `view.pieceImg` helper — no Unicode glyphs anywhere any more,
  and the icon sprite is deleted. Proportions come from the
  artwork itself (king 1.00, queen 0.82, bishop 0.78, knight
  0.75, rook 0.72, pawn 0.60 of the king's height); the kings
  carry an 8px trim (`--trim`) and every piece is lifted 7px
  (`translateY(-7px)`) off the shared baseline. Both knights
  face right — the images are never mirrored. (Superseded
  Dec 17, 2026 by the Cburnett set below, at Jeff's request.)
- **Wooden thock move sound (Dec 9, 2026).** The old 440 Hz blips
  are replaced by the artifact's thock: three WebAudio layers
  starting together — a band-passed noise click (1700 Hz, Q 0.9),
  a low sine thump dropping 190 → 72 Hz, and a quiet triangle
  body resonance (430 → 260 Hz). Captures land heavier
  (strength 1.15); check and checkmate add the same sine chimes
  as before on top of the thock. All parameters live in `CONFIG`.
  (Superseded Dec 10, 2026 by the ring below, at Jeff's request.)
- **Who plays first switch (Dec 10, 2026).** A two-way switch in
  the top bar, between the title and the sound/language buttons:
  "You first" (you play White) or "Computer first" (the computer
  opens as White and you play Black, at the bottom). Choosing
  "Computer first" flips the board, locks the switch and starts
  the computer's opening move at once; the switch locks as soon
  as the first move is played, and Reset (or Undo all the way
  back to the start) opens it again. Everything follows the
  human's side, not White: input, Hint, Undo, the bar and
  captured-row labels, the thinking dot (now on the computer's
  bar, whichever colour that is — so the white bar gets a second
  thinking-dot span), the win/lose sound and the checkmate
  message. The engine's `bestHintMove` already searched for the
  side to move, so it needed no change — only its comment. The
  switch wraps to its own line on a narrow phone. Ten new state
  tests and six new harness checks cover it (see "Tests").
- **Quick ring move sound (Dec 10, 2026).** Jeff asked for a quick
  ring after either player moves, instead of the wooden thock:
  four sine partials starting together — the C6 fundamental
  (1046.5 Hz, gain 0.18, ringing 0.38 s) and three quieter,
  higher partials that fade faster (2093 / 2637 / 3520 Hz).
  The whole ring is over in well under half a second. Captures
  ring stronger (strength 1.15); check and checkmate add the same
  sine chimes as before on top of the ring. All parameters live
  in `CONFIG` (`RING_PARTIALS` etc.); the thock's constants and
  its `moveThock` are gone, not just unused. Six new audio tests
  (`tests/audio.test.mjs`) stub WebAudio and count the
  oscillators each sound builds, so the ring is proven without
  real audio hardware.
- **Win celebration (Dec 10, 2026).** Jeff asked for a player win
  to be more noticeable — "like a player win a game" — and chose
  both a banner and a fanfare. When the human checkmates the
  computer, a gold-framed card pops over the board: the player's
  own king (white or black as played), "Checkmate — you win!" in
  large type, a congratulations line naming the level beaten, and
  the game's moves / time / hints, with ~90 confetti pieces in
  the board's colours falling behind it. Play again starts a
  fresh game at once (no confirmation — the game is over); View
  board, a tap on the dimmed backdrop, or Escape dismisses the
  card and leaves the small result banner showing, so Undo and
  Reset stay reachable. A computer win or a draw keeps the quiet
  banner only — no celebration for the wrong side. The fanfare
  replaces the old three-note win arpeggio: a rising C-major
  flourish (C–E–G, then a long high C held over a full C-major
  chord with a low C underneath) plus two sparkle notes, about
  two seconds, scheduled on the audio clock in one go so it
  cannot drift, and obeying the same speaker mute as every other
  sound. All note data lives in `CONFIG` (`FANFARE_MELODY` /
  `FANFARE_CHORD`); the old `WIN_FREQS` / `WIN_DUR` / `WIN_GAIN`
  are gone. The card is driven by one state flag
  (`celebrationShown`, set in `finishGame` from `playerWon`,
  cleared by new game / undo / dismiss), and the view renders
  it from that flag — re-saying its words on every render (so a
  language switch while it is up re-translates it in place) but
  dropping the confetti and moving focus to Play again only on
  the hidden → shown transition. The confetti is cleared with
  `textContent = ""`, not `innerHTML`, so the no-`innerHTML`
  guarantee in the security review still holds; the per-piece
  drift/spin go through `style.setProperty`, the skill's one
  exception for genuinely dynamic values. Six new state tests
  (Scholar's mate and Fool's mate reversed, computer win and
  draw, the three dismiss paths, a language switch while the
  card is up) and two new audio tests (the fanfare tables and
  the 24-oscillator build with its start times) cover it, plus
  one harness check for the overlay's presence and hidden-by-
  default state (see "Tests").
- **Fullscreen button (Dec 10, 2026).** Jeff asked for the game to
  maximise like Cross Math; Cross Math's only maximising mode is
  its fullscreen button, so he chose "Add a fullscreen button like
  Cross Math". The button sits last in the top bar, after the
  language button, reusing Cross Math's blue expand/collapse
  glyphs (the same paths, swapped by `aria-pressed`) and its
  wiring: the real Fullscreen API first — requested on
  `document.documentElement`, no vendor prefixes, no
  `fullscreenEnabled` gating (the button is always shown, because
  a sandboxed app frame reports `fullscreenEnabled === false`) —
  and an expanded in-page fallback where the API is missing or the
  request is denied. In fullscreen the column widens from 620px
  to 760px and centres, so the board grows; the button, Esc, or
  leaving native fullscreen restores the normal size. The label
  (Full screen / Exit full screen, 全屏 / 退出全屏) is set
  imperatively on `aria-label`/`title` by `updateFullscreenButton`,
  which `applyLang` also calls, so it follows the language. One
  sync point: native entry/exit (`fullscreenchange`), the fallback
  and language switches all go through `updateFullscreenButton`,
  so the glyph, the body classes and the words can never disagree;
  the `expandedFallback` flag lives at view-module level, not in
  game state, and no game action ever touches it. Escape dismisses
  the win card first and only then the fallback, exactly as the
  artifact does. Seven new state tests (fallback toggle,
  `fullscreenchange` sync, rejection fallback, native enter/exit,
  Escape, language labels, missing-button guard) and four new
  harness checks cover it (see "Tests").
- **Cburnett PNG pieces (Dec 17, 2026).** Jeff sent a screenshot
  of a board whose flat black-and-white pieces he liked ("very
  nice even though they are not 3-D"), but the cutouts from it
  had fuzzy edges he rejected — the board in his screenshot was
  showing the standard Cburnett set (the Wikipedia/lichess
  pieces), so he chose the original vector set instead. The
  twelve `assets/*-transparent.png` files are renders of the
  original Cburnett SVGs, replaced under the same names —
  `view.pieceImg`, the title / label icons and the
  win-celebration king needed no code change, and `index.html`
  preloads all twelve. Pieces by Colin M.L. Burnett (Cburnett),
  used under the BSD license, source Wikimedia Commons. Sizing
  follows the set's proportions, scaled by one common factor
  through the same `--ph` shares: king 80% of a square, queen
  1.01, bishop 0.99, knight 0.96, rook and pawn 0.90 of the king
  (measured on the board Jeff sent: king 53px, queen 54, bishop
  53, knight 51, rook 48, pawn 48). Every piece stands on one
  baseline 7% up from the square's bottom edge — the preview
  Jeff approved — and the old set's 8px king trim and 7px lift
  are gone, not just unused. Captured trays (30px), promotion
  chooser (54px), drag ghost (the board formula) and win king
  (96px) keep their king heights and read the same shares. Both
  knights face left in this set — still never mirrored. Two
  state tests (the twelve `pieceImg` images and the
  stylesheet's shares/formulas, with the trim and lift asserted
  absent) and the harness's piece check (all 32 loaded,
  proportions and baseline measured per square) cover it.
- **Sound + language buttons reuse the Cross Math styling
  (Dec 9, 2026).** Both buttons are the Cross Math game's exact
  blue (`--sort-ink`, #3355c4 / #93aef5), 20px icons, 8px/10px
  padding: the sound button holds both speaker SVGs inline and
  swaps them by `aria-pressed`; the language button holds the
  globe inline plus the EN / 中文 code. Undo, Hint and Flip are
  the artifact's text glyphs (↩ 💡 ⇅); Reset is an inline SVG.
- **Reset while thinking does nothing (Dec 9, 2026).** The
  artifact's `openResetConfirm` is a no-op while the computer
  thinks, so the port matches it: tapping Reset during the
  thinking pause leaves the game untouched instead of cancelling
  the reply and opening the dialog. The harness and state tests
  wait for the reply before resetting.
- **Level change re-says the turn status (Dec 9, 2026).** The
  artifact's level handler re-says the full turn status
  (including the in-check variant) when the game is live, so
  `setLevel` does the same instead of the split's plain
  "Your turn" on White's turn; after checkmate it keeps the
  result line.
- **Flip moves the player rows (Dec 9, 2026).** Jeff reported
  that the flip button swapped the board but not the names: the
  top bar still read "Computer" and the bottom "You" even with
  your (white) pieces on top. The bars, captured rows and clocks
  are all written by colour, never by screen position, so the fix
  moves the rows instead of re-teaching every writer: on flip,
  the five blocks around the board (top captured panel, Computer
  bar, board frame, You bar, bottom captured panel) reverse
  order inside their parent div, so each side's whole row-set —
  bar with name, clock and thinking dot, plus its captured row —
  travels together. The reorder runs in `render()` (so it
  follows every flip) and only when the order actually differs,
  so ordinary renders never touch the DOM. The harness flips the
  board and checks the top bar reads "You" (and back again),
  the captured labels and clocks follow, a language switch still
  re-labels in place, and a move while flipped still renders
  with the thinking dot on the Computer bar.
- **Clock ticks notify as `"clock"`.** A full render every second
  would dismiss the piece-name tooltip; ticks refresh the clock
  readouts only.
- **No test exposes real personal data.** Fixtures use test positions
  only; the one stored preference is the language code, validated
  against the language tables.

## Security review (Dec 17, 2026)

Walked against the skill's checklist; findings:

- **Inputs from outside the app: none.** The game takes no file
  uploads, no URL parameters and no user text. The only persisted
  input is the language code in `localStorage` (`chess-lang`),
  validated against the `I18N` tables with an English fallback, and
  read/written inside `try/catch` (private mode just doesn't stick).
- **Bound work:** engine search depth is capped by level (max 4) plus
  a quiescence ply cap of 6 (`CONFIG.QSEARCH_MAX_PLY`); the hint
  search runs at depth 3 (`CONFIG.HINT_DEPTH`). No user-controlled
  size drives a loop, a solve or a render. The ring is four fixed
  partials (`CONFIG.RING_PARTIALS`) — no input controls how many
  oscillators are built or how long they run; the win fanfare is
  ten fixed notes from `CONFIG.FANFARE_MELODY` / `FANFARE_CHORD`
  (20 oscillators, ~2 s) and the confetti is a fixed 90 pieces;
  the switch offers only two fixed choices ("You first" /
  "Computer first"), never free text. The fullscreen button
  toggles two body classes and one flag — no loop, no
  user-controlled size, and `requestFullscreen` / `exitFullscreen`
  are browser calls with no arguments.
- **No injection paths:** no `innerHTML`, `eval`/`Function`,
  `document.write` or dynamic URLs anywhere in the shipped code
  (verified by grep). All dynamic DOM is built with
  `createElement`/`textContent`; SAN strings are generated from
  the engine's own constants, never parsed as markup; piece image
  `src` values are built only from the piece's colour/letter and
  the fixed `PIECE_FILES` table, never from user input. The only
  `style.setProperty` uses are the drag ghost's and the tooltip's
  genuinely dynamic coordinates, plus each confetti piece's
  `--drift` / `--spin` — all values the game itself generates,
  never user input.
- **No network:** the game makes no `fetch`/XHR calls and loads no
  external resources — the twelve piece PNGs are same-origin
  relative files. It works fully offline once served.
- **No secrets** in source, tests or committed files (verified by
  grep). No API keys, tokens or passwords exist anywhere in the repo.
- **Dependencies:** the game itself has **zero runtime dependencies**.
  The only dependency is test-only: `playwright-core 1.65.2`, pinned
  exactly in `tests/package.json` with `tests/package-lock.json`
  recording its URL and integrity hash. It is never shipped.
- **Local artifacts:** `.gitignore` covers `node_modules/`,
  `tests/node_modules/`, `.DS_Store` and `*.log`. Nothing else local
  is generated by the game (no `dist/`, no build output).
- **External review:** none requested for this change; the change
  ports one artifact change (the piece-image swap — the twelve
  PNGs replaced under the same names with renders of the
  original Cburnett vector pieces, sizing unchanged, twelve
  preload links) and adds no new network, storage or permission:
  the preloads point only at the game's own same-origin assets.
  Offered as an option if Jeff wants one.

## Browser support

Baseline, widely available web platform only: ES modules, `class`,
`Set`/`Map`, `localStorage`, WebAudio, the Fullscreen API, CSS grid,
custom properties and `prefers-reduced-motion`. No Baseline-new feature is used, so no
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
