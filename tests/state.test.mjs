// Chess — state + view tests with a minimal DOM stub.
//
// The engine tests prove the rules; these prove the game shell around
// them: the real ChessGame state owner driving the real view renderer,
// including the paths a live browser game cannot script — a checkmate
// (the computer's replies are not scriptable, so Fool's mate is played
// here move by move) and a promotion chooser. No dependencies:
// node:test + node:assert/strict, run with `node --test state.test.mjs`.
//
// The stub below is deliberately tiny: it implements only the DOM
// surface view.js touches (elements, classList, dataset, textContent,
// children, createElement, getElementById/querySelector). It is a test
// fixture, not a browser — the Playwright harness covers the real one.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function makeClassList() {
  const set = new Set();
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) set.delete(c);
        else set.add(c);
      } else if (force) set.add(c);
      else set.delete(c);
    },
    contains: (c) => set.has(c),
    _set: set,
  };
}

function makeEl(tag) {
  const el = {
    tagName: (tag || "div").toUpperCase(),
    children: [],
    dataset: {},
    style: { setProperty() {} },
    classList: makeClassList(),
    disabled: false,
    scrollTop: 0,
    scrollHeight: 0,
    _attrs: new Map(),
    _listeners: {},
    appendChild(c) {
      this.children.push(c);
      return c;
    },
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
    },
    getAttribute(k) {
      return this._attrs.has(k) ? this._attrs.get(k) : null;
    },
    addEventListener(type, fn) {
      (this._listeners[type] ||= []).push(fn);
    },
    removeEventListener() {},
    focus() {}, // buttons have focus; the win card lands it on Play again
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
    closest(sel) {
      return sel === "[data-promo]" && this.dataset.promo ? this : null;
    },
    contains() {
      return true;
    },
    getBoundingClientRect() {
      return { width: 400, height: 400, left: 0, top: 0 };
    },
  };
  let text = "";
  Object.defineProperty(el, "textContent", {
    get() {
      // Like the real DOM, textContent aggregates the children's
      // text (the banner renders its message inside a <strong>).
      return text + el.children.map((c) => c.textContent || "").join("");
    },
    // Like the real DOM, assigning textContent replaces all children.
    set(v) {
      text = String(v);
      if (v === "") this.children.length = 0;
    },
  });
  Object.defineProperty(el, "className", {
    get() {
      return [...el.classList._set].join(" ");
    },
    set(v) {
      el.classList._set.clear();
      String(v)
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => el.classList._set.add(c));
    },
  });
  return el;
}

// The stub document is reset per test: every freshGame gets its own
// elements. (Sharing one document across games let an earlier game's
// timers re-render a later game's status — a stub artefact, not a
// game bug, but it made the hint test read another game's status.)
let byId = new Map();
let singles = { ".board-frame": makeEl("div"), ".levels": makeEl("div") };
function resetDocument() {
  byId = new Map();
  singles = { ".board-frame": makeEl("div"), ".levels": makeEl("div") };
}
globalThis.window = {
  innerWidth: 800,
  localStorage: { getItem: () => null, setItem() {} },
};
globalThis.document = {
  getElementById: (id) => {
    if (!byId.has(id)) byId.set(id, makeEl());
    return byId.get(id);
  },
  querySelector: (sel) => singles[sel] || null,
  querySelectorAll: () => [],
  createElement: (tag) => makeEl(tag),
  documentElement: makeEl("html"),
  // Fullscreen (Dec 10, 2026): the view reads fullscreenElement
  // and toggles classes on body, and toggleFullscreen calls
  // requestFullscreen on documentElement / exitFullscreen on
  // the document. The stub starts with no native fullscreen and
  // no request function (the denied-API frame the artifact was
  // built for); individual tests install the stubs they need and
  // put them back afterwards.
  body: makeEl("body"),
  fullscreenElement: null,
  addEventListener() {},
};

const { ChessGame } = await import("../js/state.js");
const view = await import("../js/view.js");
const { legalMoves } = await import("../js/engine.js");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A fresh game + view, wired the way main.js wires them (minus the
// drag controller and the sound player, which need a real pointer
// and real audio hardware).
function freshGame() {
  resetDocument();
  const game = new ChessGame(null);
  const els = view.collectElements();
  view.buildBoard(els, {});
  game.subscribe((_g, kind) => {
    if (kind === "clock") {
      view.renderClocks(game, els);
      return;
    }
    view.render(game, els);
    view.refreshUndoBtn(game, els);
    if (game.pendingPromo) view.openPromo(game, els, game.pendingPromo, (m) => game.choosePromo(m));
    else view.closePromo(els);
  });
  game.newGame();
  return { game, els };
}

function countPieces(els) {
  let pieces = 0;
  let coords = 0;
  for (const cell of els.board.children) {
    for (const ch of cell.children) {
      // Board pieces are <img class="piece-img pc-* piece">; the
      // "piece" class is what marks one (coords are spans).
      if (ch.className.split(" ").includes("piece")) pieces++;
      if (ch.className.startsWith("coord ")) coords++;
    }
  }
  return { pieces, coords };
}

// A captured tray's contents: the piece images it holds (by file
// name) plus whether its "None yet" placeholder is showing. The
// trays hold <img> elements now, not glyph text, so textContent
// alone can't tell a capture from an empty tray.
function trayContents(el) {
  const imgs = el.children.filter((c) => c.className.split(" ").includes("piece-img"));
  const none = el.children.find((c) => c.className.split(" ").includes("cap-none"));
  return {
    pieces: imgs.map((img) => img.src.split("/").pop()),
    noneYet: none ? none.textContent : null,
  };
}

// Play a fully-specified move through the game's own action, for
// either colour (used for the scripted Black replies the computer
// would otherwise choose itself).
function play(game, from, to, promo) {
  const m = legalMoves(game.engineState, game.engineState.turn).find(
    (x) => x.from === from && x.to === to && (!promo || x.promo === promo),
  );
  assert.ok(m, `move ${from}->${to} must be legal`);
  game.playMove(m);
}

test("new game renders 64 squares, 32 pieces and 16 coordinates", () => {
  const { game, els } = freshGame();
  assert.equal(els.board.children.length, 64);
  assert.deepEqual(countPieces(els), { pieces: 32, coords: 16 });
  assert.equal(game.engineState.turn, "w");
  assert.equal(els.status.textContent, "Your turn");
});

test("selecting a knight shows its legal targets; e4 plays and the computer replies", async () => {
  const { game, els } = freshGame();
  game.selectSquare(57); // b1 knight
  assert.deepEqual(
    [...game.selectedMoves.map((m) => m.to)].sort((a, b) => a - b),
    [40, 42], // a3, c3 — the knight jumps the b2 pawn; d2 is occupied
  );
  game.selectSquare(52); // e2 pawn
  game.tryMoveSelectedTo(36); // e4
  // The computer answers after its thinking pause (350 + 30 ms).
  await sleep(900);
  assert.equal(game.engineState.history.length, 2); // e4 + reply
  assert.equal(game.engineState.board[36], "wP"); // pawn landed on e4
  assert.equal(game.engineState.turn, "w");
  assert.equal(els.status.textContent, "Your turn");
});

test("Fool's mate: f3 e5 g4 Qh4# ends the game with the computer winning", () => {
  const { game, els } = freshGame();
  play(game, 53, 45); // f3
  play(game, 12, 28); // e5
  play(game, 54, 38); // g4
  play(game, 3, 39); // Qh4#
  assert.equal(game.over, true);
  assert.equal(game.resultInfo.reason, "checkmate");
  assert.match(els.banner.textContent, /computer wins/);
  assert.match(els.status.textContent, /computer wins/);
  assert.ok(els.banner.classList.contains("show"));
});

test("undo after checkmate reopens the game", () => {
  const { game, els } = freshGame();
  play(game, 53, 45);
  play(game, 12, 28);
  play(game, 54, 38);
  play(game, 3, 39);
  assert.equal(game.over, true);
  game.undoRound();
  assert.equal(game.over, false);
  assert.equal(game.engineState.turn, "w");
  assert.equal(els.banner.classList.contains("show"), false);
});

// Two-player mode and the Share button were removed (Dec 9, 2026):
// the game is vs Computer only, so there is no mode to switch, no
// share action and no new-game button — Reset is the restart.
// This test locks the removal in at state level; the harness
// checks the same from the live page.
test("no two-player mode, no share, no new-game button", () => {
  const { game, els } = freshGame();
  assert.equal(game.mode, undefined);
  assert.equal(typeof game.setMode, "undefined");
  assert.equal(els.modes, undefined);
  assert.equal(els.shareBtn, undefined);
  assert.equal(els.newBtn, undefined);
  assert.equal(els.toast, undefined);
  assert.equal(typeof view.applyMode, "undefined");
  assert.equal(typeof view.showToast, "undefined");
});

// The 3D view toggle was removed (Dec 4, 2026): the board is flat
// 2D only, so there is no view button, no view state and no tilted
// board class — this test locks the removal in.
test("no 3D view: no view button, no view state, board stays flat", () => {
  const { game, els } = freshGame();
  assert.equal(els.viewBtn, undefined);
  assert.equal(game.view3d, undefined);
  assert.equal(typeof game.toggleView, "undefined");
  assert.equal(els.board.classList.contains("view-3d"), false);
  assert.equal(els.boardFrame.classList.contains("view-3d"), false);
});

test("flip swaps which square is displayed first", () => {
  const { game, els } = freshGame();
  const before = els.board.children[0].getAttribute("aria-label");
  game.toggleFlip();
  const after = els.board.children[0].getAttribute("aria-label");
  assert.notEqual(after, before);
  // A 180° flip puts h1 (not h8) at the top-left: a8 goes to the
  // bottom-right, so the opposite corner takes its place.
  assert.match(after, /h1/);
});

test("language switch translates status and piece names", () => {
  const { game, els } = freshGame();
  game.setLanguage("zh");
  view.applyLang(game, els);
  view.refreshStatusText(game, els);
  assert.match(els.status.textContent, /轮到你走棋/);
  const knightCell = els.board.children.find((c) => c.getAttribute("aria-label")?.includes("b1"));
  assert.match(knightCell.getAttribute("aria-label"), /骑士/);
  // The player bars, captured rows and globe-button code follow
  // the language too (they are set by id, not data-i18n).
  assert.equal(els.topWhoLabel.textContent, "电脑");
  assert.equal(els.bottomWhoLabel.textContent, "你");
  assert.equal(els.capturedTopLabel.textContent, "电脑吃掉的棋子");
  assert.equal(els.capturedBottomLabel.textContent, "你吃掉的棋子");
  assert.equal(els.langCode.textContent, "中文");
  game.setLanguage("en");
  view.applyLang(game, els);
  view.refreshStatusText(game, els);
  assert.equal(els.status.textContent, "Your turn");
  assert.equal(els.topWhoLabel.textContent, "Computer");
  assert.equal(els.bottomWhoLabel.textContent, "You");
  assert.equal(els.capturedTopLabel.textContent, "Captured by computer");
  assert.equal(els.capturedBottomLabel.textContent, "Captured by you");
  assert.equal(els.langCode.textContent, "EN");
});

test("hint highlights a White move and says so in words", async () => {
  const { game, els } = freshGame();
  game.requestHint();
  await sleep(700); // hint delay (30 ms) + depth-3 search
  assert.ok(game.hintMove);
  const piece = game.engineState.board[game.hintMove.from];
  assert.ok(piece && piece[0] === "w", "hint must point at a White piece");
  assert.match(els.statusSub.textContent, /Hint/);
});

test("reset asks first; No leaves the game, Yes restarts it", async () => {
  const { game, els } = freshGame();
  play(game, 52, 36); // e4
  assert.equal(game.engineState.history.length, 1);
  // Reset does nothing while the computer is still thinking (the
  // reply belongs to the game being reset): wait for the reply,
  // then the dialog opens.
  game.openResetConfirm();
  assert.equal(game.resetConfirmOpen, false);
  await sleep(900); // computer replies, thinking clears
  game.openResetConfirm();
  assert.equal(game.resetConfirmOpen, true);
  assert.ok(els.resetOverlay.classList.contains("open"));
  game.closeResetConfirm();
  assert.equal(game.engineState.history.length, 2); // untouched (e4 + reply)
  game.openResetConfirm();
  game.confirmReset();
  assert.equal(game.engineState.history.length, 0);
  assert.equal(game.engineState.turn, "w");
});

test("promotion opens the chooser and the chosen piece lands", async () => {
  const { game, els } = freshGame();
  // A deterministic a-file sprint to the last rank. Black's replies
  // are chosen by the test, not the computer, so the line is fixed:
  // 1. a4 b5 2. axb5 Nc6 3. b6 Nf6 4. b7 a6 5. b8=Q. The b8 knight
  // left on move 2 (Nc6), so b8 is empty for the promotion.
  play(game, 48, 32); // a4
  play(game, 9, 25); // b5
  play(game, 32, 25); // axb5
  play(game, 1, 18); // Nc6
  play(game, 25, 17); // b6
  play(game, 6, 21); // Nf6
  play(game, 17, 9); // b7
  play(game, 8, 16); // a6
  // The b7 push scheduled a computer reply; let its timer fire and
  // clear (the stale-timer guard drops it, since Black has already
  // moved) before tapping the pawn — a tap while the computer is
  // still "thinking" is correctly blocked.
  await sleep(600);
  // Tapping the pawn then its target opens the chooser, not a move.
  game.selectSquare(9); // b7 pawn
  assert.equal(game.tryMoveSelectedTo(1), true); // b8
  assert.ok(game.pendingPromo, "chooser must be open");
  assert.equal(game.pendingPromo.length, 4);
  assert.ok(els.promoOverlay.classList.contains("open"));
  const queen = game.pendingPromo.find((m) => m.promo === "Q");
  game.choosePromo(queen);
  assert.equal(game.engineState.board[1], "wQ");
  assert.equal(game.engineState.history.length, 9); // 8 plies + b8=Q
  assert.equal(game.pendingPromo, null);
});

// The MOVES tile was removed (Dec 4, 2026) and replaced with
// captured-pieces rows: "Captured by you" (black pieces White has
// taken) and "Captured by computer" (white pieces Black has taken),
// each with its material lead and a "None yet" placeholder until
// its first capture. The rows are split, one per side — the
// computer's row above the Computer bar, yours below the You bar
// (Dec 4, 2026) — and the trays hold piece images now, with the
// placeholder as a span inside the tray. The move history is not
// kept anywhere — no move list element, no sanList in the state.
test("captured panel: both sides' captures, lead, undo and new game clear it", () => {
  const { game, els } = freshGame();
  // No move list anywhere, and both rows start on their placeholder
  // — a "None yet" span inside the tray, no piece images yet.
  assert.equal(els.moves, undefined);
  assert.equal(game.engineState.sanList, undefined);
  assert.deepEqual(trayContents(els.capturedByWhite), { pieces: [], noneYet: "None yet" });
  assert.deepEqual(trayContents(els.capturedByBlack), { pieces: [], noneYet: "None yet" });
  // 1. e4 d5 2. exd5 Qxd5: each side takes a pawn (the line is
  // played move by move through playMove, so no computer reply
  // interferes — the pending timers are synchronous here and
  // undo/newGame cancel them).
  play(game, 52, 36); // e4
  play(game, 11, 27); // d5
  play(game, 36, 27); // exd5 — White takes the pawn
  assert.deepEqual(trayContents(els.capturedByWhite), { pieces: ["black-pawn-transparent.png"], noneYet: null });
  assert.equal(els.diffWhite.textContent, "+1");
  assert.deepEqual(trayContents(els.capturedByBlack), { pieces: [], noneYet: "None yet" });
  play(game, 3, 27); // Qxd5 — Black takes the pawn back
  assert.deepEqual(trayContents(els.capturedByBlack), { pieces: ["white-pawn-transparent.png"], noneYet: null });
  // Material is level again (a pawn each), so neither side leads.
  assert.equal(els.diffWhite.textContent, "");
  assert.equal(els.diffBlack.textContent, "");
  // Undo takes back the full round (Qxd5 + exd5): both trays empty
  // again and both placeholders back.
  game.undoRound();
  assert.deepEqual(trayContents(els.capturedByWhite), { pieces: [], noneYet: "None yet" });
  assert.deepEqual(trayContents(els.capturedByBlack), { pieces: [], noneYet: "None yet" });
  // And a fresh game clears the panel too. (Undo left the game at
  // 1. e4 d5, so the capture is replayed from there, not from the
  // start — e2 is already empty.)
  play(game, 36, 27); // exd5 again
  assert.deepEqual(trayContents(els.capturedByWhite), { pieces: ["black-pawn-transparent.png"], noneYet: null });
  game.newGame();
  assert.deepEqual(trayContents(els.capturedByWhite), { pieces: [], noneYet: "None yet" });
  assert.deepEqual(trayContents(els.capturedByBlack), { pieces: [], noneYet: "None yet" });
  assert.equal(els.diffWhite.textContent, "");
});

// ---------- Who plays first (Dec 10, 2026) ----------
// The top-bar switch lets the human choose: "You first" (White,
// the default) or "Computer first" (the computer opens as White
// and you play Black, at the bottom). Once the game starts the
// switch locks; Reset — or Undo back to the start — opens it
// again. The bars, captured rows, clocks, Hint and Undo all
// follow the human's side.
test("chooseFirst('b'): board flips, computer opens as White, bars rename", async () => {
  const { game, els } = freshGame();
  game.chooseFirst("b");
  assert.equal(game.humanColor, "b");
  assert.equal(game.flipped, true);
  assert.equal(game.started, true);
  assert.equal(game.engineState.turn, "w"); // computer to open
  assert.equal(els.status.textContent, "Computer is thinking…");
  assert.match(els.statusSub.textContent, /You are Black/);
  // The switch locks the moment the choice is made.
  assert.ok(els.firstSwitch.classList.contains("disabled"));
  // The bars rename by side, not by screen position: the black
  // bar (topWhoLabel) is yours now, the white bar the computer's.
  assert.equal(els.topWhoLabel.textContent, "You");
  assert.equal(els.bottomWhoLabel.textContent, "Computer");
  assert.equal(els.capturedTopLabel.textContent, "Captured by you");
  assert.equal(els.capturedBottomLabel.textContent, "Captured by computer");
  // Nothing of yours to take back yet: Undo is disabled until
  // your first Black move.
  assert.equal(els.undoBtn.disabled, true);
  // The computer opens after its thinking pause.
  await sleep(900);
  assert.equal(game.engineState.history.length, 1);
  assert.equal(game.engineState.turn, "b");
  assert.equal(els.status.textContent, "Your turn");
  // One white piece has left the back two ranks.
  assert.equal(
    game.engineState.board.slice(48).filter((p) => p && p[0] === "w").length,
    15,
  );
});

test("chooseFirst('w') keeps you White and the switch open", () => {
  const { game, els } = freshGame();
  game.chooseFirst("w");
  assert.equal(game.humanColor, "w");
  assert.equal(game.flipped, false);
  assert.equal(game.started, false);
  assert.equal(game.engineState.turn, "w");
  assert.equal(els.status.textContent, "Your turn");
  assert.match(els.statusSub.textContent, /You are White/);
  assert.equal(els.firstSwitch.classList.contains("disabled"), false);
  assert.equal(els.topWhoLabel.textContent, "Computer");
  assert.equal(els.bottomWhoLabel.textContent, "You");
});

test("chooseFirst is ignored once the game has started", () => {
  const { game } = freshGame();
  play(game, 52, 36); // e4
  assert.equal(game.started, true);
  game.chooseFirst("b");
  assert.equal(game.humanColor, "w");
  assert.equal(game.flipped, false);
});

test("humanHasMoved as Black: not after the opening, yes after your first Black move", async () => {
  const { game } = freshGame();
  game.chooseFirst("b");
  assert.equal(game.humanHasMoved(), false);
  await sleep(900); // computer opens
  assert.equal(game.engineState.history.length, 1);
  assert.equal(game.humanHasMoved(), false); // the opening doesn't count
  play(game, 12, 28); // e7 -> e5 (legal after any White first move)
  assert.equal(game.humanHasMoved(), true);
});

test("undo as Black takes back the full round, and can't take back the opening alone", async () => {
  const { game } = freshGame();
  game.chooseFirst("b");
  await sleep(900); // computer opens
  play(game, 12, 28); // e7 -> e5
  await sleep(900); // computer replies
  assert.equal(game.engineState.history.length, 3);
  game.undoRound();
  assert.equal(game.engineState.history.length, 1); // round gone, opening stays
  assert.equal(game.engineState.board[12], "bP"); // pawn back on e7
  assert.equal(game.engineState.turn, "b");
  assert.equal(game.started, true); // still started — the opening is on the board
  // The opening alone can't be undone: nothing of yours to take back.
  game.undoRound();
  assert.equal(game.engineState.history.length, 1);
});

test("undo to the start reopens the who-plays-first choice", async () => {
  const { game } = freshGame();
  play(game, 52, 36); // e4
  await sleep(900); // computer replies
  assert.equal(game.started, true);
  game.undoRound();
  assert.equal(game.engineState.history.length, 0);
  assert.equal(game.started, false);
  // And the choice can be made again from there.
  game.chooseFirst("b");
  assert.equal(game.humanColor, "b");
  assert.equal(game.flipped, true);
});

test("hint as Black gives a Black move", async () => {
  const { game, els } = freshGame();
  game.chooseFirst("b");
  await sleep(900); // computer opens
  game.requestHint();
  await sleep(700); // hint delay (30 ms) + depth-3 search
  assert.ok(game.hintMove);
  const piece = game.engineState.board[game.hintMove.from];
  assert.ok(piece && piece[0] === "b", "hint must point at a Black piece");
  assert.equal(game.hintColor, "b");
  assert.match(els.statusSub.textContent, /Hint/);
});

test("resultMessage names the winner by your colour, not by White", () => {
  const { game } = freshGame();
  // As Black (computer first): a 0-1 is your win, a 1-0 the computer's.
  game.humanColor = "b";
  assert.equal(game.resultMessage({ result: "0-1", reason: "checkmate" }), "Checkmate — you win!");
  assert.equal(game.resultMessage({ result: "1-0", reason: "checkmate" }), "Checkmate — the computer wins");
  // As White (the default) the same results read the other way round.
  game.humanColor = "w";
  assert.equal(game.resultMessage({ result: "1-0", reason: "checkmate" }), "Checkmate — you win!");
  assert.equal(game.resultMessage({ result: "0-1", reason: "checkmate" }), "Checkmate — the computer wins");
});

test("newGame resets the choice: back to White, switch open", async () => {
  const { game, els } = freshGame();
  game.chooseFirst("b");
  await sleep(900); // computer opens
  assert.equal(game.engineState.history.length, 1);
  game.newGame();
  assert.equal(game.humanColor, "w");
  assert.equal(game.flipped, false);
  assert.equal(game.started, false);
  assert.equal(game.engineState.history.length, 0);
  assert.equal(game.engineState.turn, "w");
  assert.equal(els.topWhoLabel.textContent, "Computer");
  assert.equal(els.bottomWhoLabel.textContent, "You");
  assert.equal(els.firstSwitch.classList.contains("disabled"), false);
});

// ---------- Win celebration (Dec 10, 2026) ----------
// Only a player checkmate gets the full treatment: a gold-framed
// card over the board (the player's king, the result in large
// type, the level beaten, the game's moves / time / hints) with
// confetti falling behind it, plus the two-second fanfare
// (audio.play("win") in playMove — the sound itself is covered
// by tests/audio.test.mjs). A computer win or a draw keeps the
// small banner only. Play again starts a fresh game; View board
// (or the backdrop, or Escape) dismisses the card and leaves the
// banner showing. The mate itself is played move by move here,
// both sides scripted — the live harness cannot drive a mate,
// because the computer chooses its own replies (see
// tests/harness.mjs).
function scholarsMate(game) {
  // 1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# — the classic. Black's
  // replies are scripted, so the line is fixed.
  play(game, 52, 36); // e4
  play(game, 12, 28); // e5
  play(game, 61, 34); // Bc4
  play(game, 1, 18); // Nc6
  play(game, 59, 31); // Qh5
  play(game, 6, 21); // Nf6
  play(game, 31, 13); // Qxf7#
}

test("playerWon: true for a human checkmate in either colour, false otherwise", () => {
  const { game } = freshGame();
  // As White (the default) only a 1-0 checkmate is yours.
  assert.equal(game.playerWon({ result: "1-0", reason: "checkmate" }), true);
  assert.equal(game.playerWon({ result: "0-1", reason: "checkmate" }), false);
  assert.equal(game.playerWon({ result: "1/2-1/2", reason: "stalemate" }), false);
  assert.equal(game.playerWon({ result: "1-0", reason: "fifty" }), false);
  assert.equal(game.playerWon(null), false);
  // As Black (computer first) it reads the other way round.
  game.humanColor = "b";
  assert.equal(game.playerWon({ result: "0-1", reason: "checkmate" }), true);
  assert.equal(game.playerWon({ result: "1-0", reason: "checkmate" }), false);
  assert.equal(game.playerWon({ result: "1/2-1/2", reason: "stalemate" }), false);
});

test("Scholar's mate: you checkmate the computer, the celebration card appears", () => {
  const { game, els } = freshGame();
  scholarsMate(game);
  assert.equal(game.over, true);
  assert.equal(game.resultInfo.reason, "checkmate");
  assert.equal(game.celebrationShown, true);
  // The card is up: white king, result in large type, the level
  // beaten (Medium), and the game's stats — 4 moves (7 plies),
  // no time on the clocks yet, no hints used.
  assert.ok(els.winOverlay.classList.contains("show"));
  assert.match(els.winKing.getAttribute("src"), /white-king-transparent\.png$/);
  assert.equal(els.winTitle.textContent, "Checkmate — you win!");
  assert.match(els.winSubtitle.textContent, /Congratulations — you beat the computer on Medium\./);
  assert.equal(els.winStats.textContent, "4 moves · 0:00 · 0 hints");
  // The two buttons are there (their labels come from data-i18n
  // via applyLang, which the stub's querySelectorAll cannot
  // reach — the harness asserts the real labels in the browser,
  // like the Reset dialog's Yes/No).
  // A shower of confetti fell behind the card, and the small
  // result banner is showing underneath it too.
  assert.equal(els.winConfetti.children.length, 90);
  assert.match(els.banner.textContent, /you win/);
  assert.ok(els.banner.classList.contains("show"));
});

test("Fool's mate reversed: you checkmate as Black, the card shows your black king", () => {
  const { game, els } = freshGame();
  // You are Black this game (the human colour is set directly —
  // chooseFirst("b") would also start the computer's opening
  // move; the switch itself is covered by its own tests). White's
  // replies are scripted, so the line is fixed.
  game.humanColor = "b";
  play(game, 53, 45); // f3
  play(game, 12, 28); // e5 — your move
  play(game, 54, 38); // g4
  play(game, 3, 39); // Qh4# — your move
  assert.equal(game.over, true);
  assert.equal(game.resultInfo.reason, "checkmate");
  assert.equal(game.celebrationShown, true);
  assert.ok(els.winOverlay.classList.contains("show"));
  assert.match(els.winKing.getAttribute("src"), /black-king-transparent\.png$/);
  assert.equal(els.winTitle.textContent, "Checkmate — you win!");
  assert.match(els.winSubtitle.textContent, /Congratulations — you beat the computer on Medium\./);
  assert.equal(els.winStats.textContent, "2 moves · 0:00 · 0 hints"); // Fool's mate is 4 plies
  assert.equal(els.winConfetti.children.length, 90);
});

test("computer win and draw: banner only, no celebration", () => {
  // Fool's mate, the computer winning: the banner shows, the
  // card never appears and no confetti falls.
  const { game, els } = freshGame();
  play(game, 53, 45);
  play(game, 12, 28);
  play(game, 54, 38);
  play(game, 3, 39);
  assert.equal(game.over, true);
  assert.equal(game.celebrationShown, false);
  assert.equal(els.winOverlay.classList.contains("show"), false);
  assert.equal(els.winConfetti.children.length, 0);
  assert.match(els.banner.textContent, /computer wins/);
  // A draw is the same: the banner shows, the card stays down.
  const drawn = freshGame();
  drawn.game.finishGame({ result: "1/2-1/2", reason: "stalemate" });
  assert.equal(drawn.game.over, true);
  assert.equal(drawn.game.celebrationShown, false);
  assert.equal(drawn.els.winOverlay.classList.contains("show"), false);
  assert.equal(drawn.els.winConfetti.children.length, 0);
  assert.match(drawn.els.banner.textContent, /Stalemate/);
});

test("dismiss paths: View board, new game and undo all take the card down", () => {
  // View board dismisses the card but leaves the banner (and
  // the finished game) in place.
  const { game, els } = freshGame();
  scholarsMate(game);
  assert.ok(els.winOverlay.classList.contains("show"));
  game.dismissWinCelebration();
  assert.equal(game.celebrationShown, false);
  assert.equal(els.winOverlay.classList.contains("show"), false);
  assert.equal(els.winConfetti.children.length, 0);
  assert.equal(game.over, true); // the game stays over
  assert.ok(els.banner.classList.contains("show"));
  // Dismissing again is a no-op, not an error.
  game.dismissWinCelebration();
  assert.equal(game.over, true);
  // Play again (a fresh game) takes the card down too.
  const again = freshGame();
  scholarsMate(again.game);
  assert.ok(again.els.winOverlay.classList.contains("show"));
  again.game.newGame();
  assert.equal(again.game.celebrationShown, false);
  assert.equal(again.els.winOverlay.classList.contains("show"), false);
  assert.equal(again.els.winConfetti.children.length, 0);
  assert.equal(again.game.engineState.history.length, 0);
  // And undoing the mating move reopens the game, card and all.
  const undone = freshGame();
  scholarsMate(undone.game);
  assert.ok(undone.els.winOverlay.classList.contains("show"));
  undone.game.undoRound();
  assert.equal(undone.game.over, false);
  assert.equal(undone.game.celebrationShown, false);
  assert.equal(undone.els.winOverlay.classList.contains("show"), false);
  assert.equal(undone.els.banner.classList.contains("show"), false);
});

test("language switch while the card is up re-says it in Chinese", () => {
  const { game, els } = freshGame();
  scholarsMate(game);
  assert.ok(els.winOverlay.classList.contains("show"));
  assert.equal(els.winConfetti.children.length, 90);
  game.setLanguage("zh");
  view.applyLang(game, els);
  view.refreshStatusText(game, els);
  view.render(game, els);
  assert.equal(els.winTitle.textContent, "将死 — 你赢了!");
  assert.match(els.winSubtitle.textContent, /恭喜你 — 你战胜了中等难度的电脑。/);
  assert.match(els.winStats.textContent, /4 步 · 用时 0:00 · 提示 0 次/);
  // The buttons' labels come from data-i18n via applyLang (the
  // stub cannot reach them); the harness asserts the real
  // "再来一局" / "查看棋盘" labels in the browser.
  // Re-saying the card must not drop a second shower of confetti.
  assert.equal(els.winConfetti.children.length, 90);
  // And back to English it reads the same as before.
  game.setLanguage("en");
  view.applyLang(game, els);
  view.refreshStatusText(game, els);
  view.render(game, els);
  assert.equal(els.winTitle.textContent, "Checkmate — you win!");
  assert.match(els.winSubtitle.textContent, /Congratulations — you beat the computer on Medium\./);
});

test("applyFirstSwitch: pressed state and lock follow the game", () => {
  const { game } = freshGame();
  const youBtn = makeEl("button"); youBtn.dataset.first = "you";
  const compBtn = makeEl("button"); compBtn.dataset.first = "computer";
  const sw = makeEl("div");
  const els2 = { firstSwitch: sw, firstBtns: [youBtn, compBtn] };
  view.applyFirstSwitch(game, els2);
  assert.equal(youBtn.getAttribute("aria-pressed"), "true");
  assert.equal(compBtn.getAttribute("aria-pressed"), "false");
  assert.equal(youBtn.disabled, false);
  assert.equal(compBtn.disabled, false);
  assert.equal(sw.classList.contains("disabled"), false);
  // Computer first: the pressed button flips and the switch locks.
  game.chooseFirst("b");
  view.applyFirstSwitch(game, els2);
  assert.equal(youBtn.getAttribute("aria-pressed"), "false");
  assert.equal(compBtn.getAttribute("aria-pressed"), "true");
  assert.equal(youBtn.disabled, true);
  assert.equal(compBtn.disabled, true);
  assert.equal(sw.classList.contains("disabled"), true);
});

// ---------- Fullscreen (Dec 10, 2026) ----------
// The expandedFallback flag lives at view-module level (like the
// promo callbacks WeakMap), so it persists across freshGame() calls
// inside this file: every test below starts by switching it off
// (setExpandedFallback(false) is idempotent) and the stub document
// starts each test with no native fullscreen and no request
// function — the denied-API frame the artifact was built for.
// The stub document's body and documentElement are shared too, so
// the request/exit stubs installed here are always removed again.
function fullscreenCleanup(game, els) {
  view.setExpandedFallback(false, game, els);
  document.fullscreenElement = null;
  delete document.documentElement.requestFullscreen;
  delete document.exitFullscreen;
}

test("fullscreen toggles the expanded fallback when the API is missing", () => {
  const { game, els } = freshGame();
  fullscreenCleanup(game, els);
  view.applyLang(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "false");
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "Full screen");
  assert.equal(document.body.classList.contains("is-fullscreen"), false);
  assert.equal(document.body.classList.contains("is-expanded"), false);
  // No requestFullscreen on the stub documentElement: the first
  // tap expands in-page instead.
  view.toggleFullscreen(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "true");
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "Exit full screen");
  assert.equal(els.fullscreenBtn.getAttribute("title"), "Exit full screen");
  assert.equal(document.body.classList.contains("is-fullscreen"), true);
  assert.equal(document.body.classList.contains("is-expanded"), true);
  // A second tap collapses it back.
  view.toggleFullscreen(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "false");
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "Full screen");
  assert.equal(document.body.classList.contains("is-fullscreen"), false);
  assert.equal(document.body.classList.contains("is-expanded"), false);
  fullscreenCleanup(game, els);
});

test("fullscreenchange sync: native fullscreen entry updates the button", () => {
  const { game, els } = freshGame();
  fullscreenCleanup(game, els);
  view.applyLang(game, els);
  // Native entry: the browser sets fullscreenElement and fires
  // fullscreenchange, which main wires to updateFullscreenButton.
  document.fullscreenElement = document.documentElement;
  view.updateFullscreenButton(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "true");
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "Exit full screen");
  assert.equal(document.body.classList.contains("is-fullscreen"), true);
  // Native, not the fallback: no is-expanded class.
  assert.equal(document.body.classList.contains("is-expanded"), false);
  // Native exit (Esc in the browser): the element clears and the
  // same sync takes the button back down.
  document.fullscreenElement = null;
  view.updateFullscreenButton(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "false");
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "Full screen");
  assert.equal(document.body.classList.contains("is-fullscreen"), false);
  fullscreenCleanup(game, els);
});

test("requestFullscreen rejection falls back to the expanded mode", async () => {
  const { game, els } = freshGame();
  fullscreenCleanup(game, els);
  document.documentElement.requestFullscreen = () => Promise.reject(new Error("denied"));
  view.toggleFullscreen(game, els);
  // The rejection lands asynchronously; the fallback must be up
  // once the promise's catch has run.
  await sleep(10);
  assert.equal(view.isExpandedFallback(), true);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "true");
  assert.equal(document.body.classList.contains("is-expanded"), true);
  fullscreenCleanup(game, els);
});

test("requestFullscreen success enters native mode; toggle exits it", async () => {
  const { game, els } = freshGame();
  fullscreenCleanup(game, els);
  document.documentElement.requestFullscreen = function () {
    document.fullscreenElement = document.documentElement;
    return Promise.resolve();
  };
  document.exitFullscreen = function () {
    document.fullscreenElement = null;
    return Promise.resolve();
  };
  view.toggleFullscreen(game, els);
  await sleep(10);
  // The request succeeded, so no fallback was taken — but the
  // button only learns about native entry from fullscreenchange.
  assert.equal(view.isExpandedFallback(), false);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "false");
  view.updateFullscreenButton(game, els); // the fullscreenchange sync
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "true");
  assert.equal(document.body.classList.contains("is-fullscreen"), true);
  assert.equal(document.body.classList.contains("is-expanded"), false);
  // Toggling while native fullscreen is up exits it (and the
  // exitFullscreen stub clears the element, as the browser would).
  view.toggleFullscreen(game, els);
  assert.equal(document.fullscreenElement, null);
  view.updateFullscreenButton(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "false");
  assert.equal(document.body.classList.contains("is-fullscreen"), false);
  fullscreenCleanup(game, els);
});

test("Escape exits the expanded fallback; other keys do not", () => {
  const { game, els } = freshGame();
  fullscreenCleanup(game, els);
  view.toggleFullscreen(game, els); // fallback on (no API in the stub)
  assert.equal(view.isExpandedFallback(), true);
  view.onFullscreenKeydown(game, els, { key: "Enter" });
  assert.equal(view.isExpandedFallback(), true);
  view.onFullscreenKeydown(game, els, { key: "Escape" });
  assert.equal(view.isExpandedFallback(), false);
  assert.equal(els.fullscreenBtn.getAttribute("aria-pressed"), "false");
  assert.equal(document.body.classList.contains("is-fullscreen"), false);
  // The legacy "Esc" key value works too.
  view.toggleFullscreen(game, els);
  view.onFullscreenKeydown(game, els, { key: "Esc" });
  assert.equal(view.isExpandedFallback(), false);
  fullscreenCleanup(game, els);
});

test("fullscreen labels follow the language setting", () => {
  const { game, els } = freshGame();
  fullscreenCleanup(game, els);
  view.applyLang(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "Full screen");
  view.toggleFullscreen(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "Exit full screen");
  game.setLanguage("zh");
  view.applyLang(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "退出全屏");
  assert.equal(els.fullscreenBtn.getAttribute("title"), "退出全屏");
  view.toggleFullscreen(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "全屏");
  game.setLanguage("en");
  view.applyLang(game, els);
  assert.equal(els.fullscreenBtn.getAttribute("aria-label"), "Full screen");
  fullscreenCleanup(game, els);
});

test("updateFullscreenButton tolerates a missing button", () => {
  const { game } = freshGame();
  // collectElements always finds the button in the real page, but
  // the update must not throw when a markup change drops it.
  assert.doesNotThrow(() => view.updateFullscreenButton(game, {}));
  assert.doesNotThrow(() => view.setExpandedFallback(true, game, {}));
  assert.equal(view.isExpandedFallback(), true);
  view.setExpandedFallback(false, game, {});
  assert.equal(view.isExpandedFallback(), false);
});

// ---------- Cburnett piece set (Dec 17, 2026) ----------
// Jeff chose the flat black-and-white Cburnett set — renders of
// the original vector pieces (the Wikipedia/lichess set) — after
// rejecting screenshot cutouts of the same set for their fuzzy
// edges, replacing the checkerboard photographs. These two
// tests lock the swap in: pieceImg must build the twelve asset
// images with their pc-* classes, and the stylesheet must keep
// the set's proportions (king 80% of a square;
// queen 1.01, bishop 0.99, knight 0.96, rook and pawn 0.90 of
// the king) on the shared 7% baseline — with no king trim and
// no 7px lift left over from the old set. The harness measures
// the same geometry in a real browser.

test("pieceImg builds the twelve Cburnett-set images with pc-* classes", () => {
  const names = { K: "king", Q: "queen", R: "rook", B: "bishop", N: "knight", P: "pawn" };
  for (const [color, word] of [["w", "white"], ["b", "black"]]) {
    for (const [letter, name] of Object.entries(names)) {
      const img = view.pieceImg(color, letter, "piece");
      assert.equal(img.src, `assets/${word}-${name}-transparent.png`);
      assert.equal(img.className, `piece-img pc-${letter.toLowerCase()} piece`);
      assert.equal(img.draggable, false);
    }
  }
});

test("piece sizing: --ph shares, 80% board formula, 7% baseline, no trim or lift", () => {
  const css = readFileSync(new URL("../css/game.css", import.meta.url), "utf8");
  // The measured shares of the king's height, one per type.
  const shares = { k: "1", q: "1.01", b: "0.99", n: "0.96", r: "0.90", p: "0.90" };
  for (const [cls, ph] of Object.entries(shares)) {
    assert.match(css, new RegExp(`\\.pc-${cls} \\{ --ph: ${ph.replace(".", "\\.")}; \\}`),
      `.pc-${cls} share`);
  }
  // Board and drag ghost share the king-height formula and the
  // 7% baseline; tray and promotion chooser keep their fixed
  // king heights (30px / 54px) times the same share.
  assert.match(css, /\.sq \.piece \{[^}]*height: calc\(80% \* var\(--ph, 1\)\); margin-bottom: 7%;/);
  assert.match(css, /\.drag-piece \.piece-img \{[^}]*height: calc\(80% \* var\(--ph, 1\)\); margin-bottom: 7%;/);
  assert.match(css, /\.captured \.piece-img \{[^}]*height: calc\(30px \* var\(--ph, 1\)\);/);
  assert.match(css, /\.promo-choices \.piece-img \{[^}]*height: calc\(54px \* var\(--ph, 1\)\);/);
  // The old set's tweaks are gone, not just unused: no king trim
  // variable and no 7px lift anywhere in the stylesheet.
  assert.doesNotMatch(css, /--trim/);
  assert.doesNotMatch(css, /translateY\(-7px\)/);
});
