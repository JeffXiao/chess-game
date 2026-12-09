/* ================================================================
   Engine tests — node:test + node:assert/strict, no dependencies.
   Run:  node --test tests/engine.test.mjs
   ----------------------------------------------------------------
   All positions are fake/test positions built in the tests
   themselves (no real games, no personal data). The engine is
   pure, so every test just builds a state, calls the engine and
   asserts on the result — no DOM, no timers, no randomness
   (chooseComputerMove gets an injected deterministic randomFn).
   ================================================================ */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  VALUES, PST, initialState, rowOf, colOf, sqOf, onBoard, opp,
  squareName, positionKey, isAttacked, findKing, inCheck,
  genPseudo, makeMove, unmakeMove, legalMoves, evaluate,
  orderMoves, qsearch, search, searchRoot, chooseComputerMove,
  bestHintMove, toSAN, gameResult, insufficientMaterial,
} from "../js/engine.js";
import { CONFIG } from "../js/config.js";

/* ---------- helpers ---------- */

// "e4" -> 36 (row 4, col 4). Row 0 is rank 8.
function sq(name) {
  return (8 - Number(name[1])) * 8 + (name.charCodeAt(0) - 97);
}

// Build a state from a {square: "wP"} map. Kings must be supplied
// by the caller (most rules need both kings on the board).
function customState(pieces, turn = "w",
    castling = { K: false, Q: false, k: false, q: false },
    ep = -1, halfmove = 0) {
  const st = initialState();
  st.board = new Array(64).fill(null);
  for (const [name, piece] of Object.entries(pieces)) st.board[sq(name)] = piece;
  st.turn = turn;
  st.castling = { ...castling };
  st.ep = ep;
  st.halfmove = halfmove;
  return st;
}

// Play a legal move by square names, maintaining posCounts
// exactly the way the state layer does (makeMove itself does not
// touch it). Returns {move, san}. There is no move-history list:
// the move list was removed (Dec 4, 2026) and is not kept
// anywhere, hidden or otherwise.
function play(st, from, to, promo = null) {
  const m = legalMoves(st, st.turn).find(
    (x) => x.from === sq(from) && x.to === sq(to) && (x.promo || null) === (promo || null));
  assert.ok(m, `expected a legal move ${from}-${to}${promo ? "=" + promo : ""}`);
  const san = toSAN(st, m);
  makeMove(st, m);
  const key = positionKey(st);
  st.posCounts[key] = (st.posCounts[key] || 0) + 1;
  return { move: m, san };
}

// Snapshot of everything make/unmake must restore exactly.
function snapshot(st) {
  return JSON.stringify({
    board: st.board,
    castling: st.castling,
    ep: st.ep,
    halfmove: st.halfmove,
    turn: st.turn,
    historyLength: st.history.length,
  });
}

// Recursive perft: count leaf nodes by counting legal moves.
function perft(st, depth) {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of legalMoves(st, st.turn)) {
    makeMove(st, m);
    n += perft(st, depth - 1);
    unmakeMove(st);
  }
  return n;
}

// Fool's mate end position (White to move, checkmated).
function foolsMateEnd() {
  const st = initialState();
  st.posCounts[positionKey(st)] = 1;
  play(st, "f2", "f3");
  play(st, "e7", "e5");
  play(st, "g2", "g4");
  play(st, "d8", "h4");
  return st;
}

/* ---------- state shape & square helpers ---------- */

test("initialState: standard setup, White to move, all castling rights", () => {
  const st = initialState();
  assert.equal(st.board.filter(Boolean).length, 32);
  assert.equal(st.turn, "w");
  assert.deepEqual(st.castling, { K: true, Q: true, k: true, q: true });
  assert.equal(st.ep, -1);
  assert.equal(st.halfmove, 0);
  assert.deepEqual(st.history, []);
  assert.deepEqual(st.posCounts, {});
  assert.equal(st.sanList, undefined, "no move-history list is kept");
  assert.equal(st.board[sq("e1")], "wK");
  assert.equal(st.board[sq("e8")], "bK");
  assert.equal(st.board[sq("a1")], "wR");
  assert.equal(st.board[sq("h8")], "bR");
  assert.equal(st.board[sq("d1")], "wQ");
  assert.equal(st.board[sq("a7")], "bP");
});

test("square helpers: rowOf/colOf/sqOf/squareName/onBoard/opp round-trip", () => {
  assert.equal(sqOf(0, 0), 0);
  assert.equal(sqOf(7, 7), 63);
  assert.equal(rowOf(sq("e4")), 4);
  assert.equal(colOf(sq("e4")), 4);
  assert.equal(squareName(0), "a8");
  assert.equal(squareName(63), "h1");
  assert.equal(squareName(sq("e4")), "e4");
  assert.equal(onBoard(0, 0), true);
  assert.equal(onBoard(7, 7), true);
  assert.equal(onBoard(-1, 0), false);
  assert.equal(onBoard(0, 8), false);
  assert.equal(onBoard(8, 0), false);
  assert.equal(opp("w"), "b");
  assert.equal(opp("b"), "w");
  // Every square name parses back to its own index.
  for (let i = 0; i < 64; i++) assert.equal(sq(squareName(i)), i);
});

/* ---------- perft (move generation correctness) ---------- */

test("perft depth 1 from the start position = 20", () => {
  assert.equal(perft(initialState(), 1), 20);
});

test("perft depth 2 from the start position = 400", () => {
  assert.equal(perft(initialState(), 2), 400);
});

test("perft depth 3 from the start position = 8902", () => {
  assert.equal(perft(initialState(), 3), 8902);
});

test("perft depth 4 from the start position = 197281", () => {
  assert.equal(perft(initialState(), 4), 197281);
});

/* ---------- checkmate / stalemate ---------- */

test("Fool's mate is checkmate, 0-1", () => {
  const st = foolsMateEnd();
  assert.equal(inCheck(st.board, "w"), true);
  assert.equal(legalMoves(st, "w").length, 0);
  assert.deepEqual(gameResult(st), { result: "0-1", reason: "checkmate" });
});

test("Scholar's mate is checkmate, 1-0", () => {
  const st = initialState();
  st.posCounts[positionKey(st)] = 1;
  play(st, "e2", "e4");
  play(st, "e7", "e5");
  play(st, "f1", "c4");
  play(st, "b8", "c6");
  play(st, "d1", "h5");
  play(st, "g8", "f6");
  const last = play(st, "h5", "f7");
  assert.equal(last.san, "Qxf7#");
  assert.equal(inCheck(st.board, "b"), true);
  assert.equal(legalMoves(st, "b").length, 0);
  assert.deepEqual(gameResult(st), { result: "1-0", reason: "checkmate" });
});

test("stalemate is a draw (king on h8, queen on g6, king on f7)", () => {
  const st = customState({ h8: "bK", f7: "wK", g6: "wQ" }, "b");
  assert.equal(inCheck(st.board, "b"), false);
  assert.equal(legalMoves(st, "b").length, 0);
  assert.deepEqual(gameResult(st), { result: "draw", reason: "stalemate" });
});

/* ---------- castling ---------- */

test("castling kingside (White): king to g1, rook to f1, rights lost", () => {
  const st = customState(
    { e1: "wK", h1: "wR", a1: "wR", e8: "bK" }, "w",
    { K: true, Q: true, k: false, q: false });
  const castle = legalMoves(st, "w").find((m) => m.castle === "K");
  assert.ok(castle, "O-O should be legal");
  assert.equal(toSAN(st, castle), "O-O");
  makeMove(st, castle);
  assert.equal(st.board[sq("g1")], "wK");
  assert.equal(st.board[sq("f1")], "wR");
  assert.equal(st.board[sq("e1")], null);
  assert.equal(st.board[sq("h1")], null);
  assert.equal(st.castling.K, false);
  assert.equal(st.castling.Q, false);
});

test("castling queenside (White): king to c1, rook to d1", () => {
  const st = customState(
    { e1: "wK", h1: "wR", a1: "wR", e8: "bK" }, "w",
    { K: true, Q: true, k: false, q: false });
  const castle = legalMoves(st, "w").find((m) => m.castle === "Q");
  assert.ok(castle, "O-O-O should be legal");
  assert.equal(toSAN(st, castle), "O-O-O");
  makeMove(st, castle);
  assert.equal(st.board[sq("c1")], "wK");
  assert.equal(st.board[sq("d1")], "wR");
  assert.equal(st.board[sq("a1")], null);
});

test("castling both sides (Black): O-O and O-O-O", () => {
  const st = customState(
    { e8: "bK", h8: "bR", a8: "bR", e1: "wK" }, "b",
    { K: false, Q: false, k: true, q: true });
  const kingside = legalMoves(st, "b").find((m) => m.castle === "k");
  assert.ok(kingside);
  assert.equal(toSAN(st, kingside), "O-O");
  makeMove(st, kingside);
  assert.equal(st.board[sq("g8")], "bK");
  assert.equal(st.board[sq("f8")], "bR");
  assert.equal(st.castling.k, false);
  assert.equal(st.castling.q, false);
  // Queenside on a fresh copy of the same position.
  const st2 = customState(
    { e8: "bK", h8: "bR", a8: "bR", e1: "wK" }, "b",
    { K: false, Q: false, k: true, q: true });
  const queenside = legalMoves(st2, "b").find((m) => m.castle === "q");
  assert.ok(queenside);
  assert.equal(toSAN(st2, queenside), "O-O-O");
  makeMove(st2, queenside);
  assert.equal(st2.board[sq("c8")], "bK");
  assert.equal(st2.board[sq("d8")], "bR");
});

test("king move loses both castling rights on that side", () => {
  const st = customState(
    { e1: "wK", h1: "wR", a1: "wR", e8: "bK" }, "w",
    { K: true, Q: true, k: false, q: false });
  play(st, "e1", "e2");
  assert.equal(st.castling.K, false);
  assert.equal(st.castling.Q, false);
});

test("rook move loses only that side's castling right", () => {
  const st = customState(
    { e1: "wK", h1: "wR", a1: "wR", e8: "bK" }, "w",
    { K: true, Q: true, k: false, q: false });
  play(st, "h1", "h2");
  assert.equal(st.castling.K, false);
  assert.equal(st.castling.Q, true);
  const st2 = customState(
    { e1: "wK", h1: "wR", a1: "wR", e8: "bK" }, "w",
    { K: true, Q: true, k: false, q: false });
  play(st2, "a1", "a2");
  assert.equal(st2.castling.Q, false);
  assert.equal(st2.castling.K, true);
});

test("rook captured on its home square loses that castling right", () => {
  const st = customState(
    { a1: "wR", e1: "wK", h1: "wR", a8: "bR", e8: "bK" }, "b",
    { K: true, Q: true, k: true, q: true });
  play(st, "a8", "a1");
  assert.equal(st.board[sq("a1")], "bR");
  assert.equal(st.castling.Q, false);
  assert.equal(st.castling.K, true);
});

test("castling is illegal when an enemy rook attacks the transit square", () => {
  // Black rook on f8 attacks f1 down the open f-file.
  const st = customState(
    { e1: "wK", h1: "wR", f8: "bR", a8: "bK" }, "w",
    { K: true, Q: false, k: false, q: false });
  assert.equal(legalMoves(st, "w").some((m) => m.castle === "K"), false);
});

test("castling is illegal when a piece sits between king and rook", () => {
  const st = customState(
    { e1: "wK", h1: "wR", f1: "wN", e8: "bK" }, "w",
    { K: true, Q: false, k: false, q: false });
  assert.equal(legalMoves(st, "w").some((m) => m.castle === "K"), false);
});

test("castling is illegal while the king is in check", () => {
  const st = customState(
    { e1: "wK", h1: "wR", e8: "bR", a8: "bK" }, "w",
    { K: true, Q: false, k: false, q: false });
  assert.equal(inCheck(st.board, "w"), true);
  assert.equal(legalMoves(st, "w").some((m) => m.castle === "K"), false);
});

/* ---------- en passant ---------- */

test("en passant (White): captures the pawn and the SAN is exd6", () => {
  const st = customState(
    { e5: "wP", d7: "bP", e1: "wK", e8: "bK" }, "b");
  play(st, "d7", "d5");
  assert.equal(st.ep, sq("d6"), "double push sets the ep target");
  const epMove = legalMoves(st, "w").find((m) => m.ep);
  assert.ok(epMove, "exd6 e.p. should be legal");
  const { san } = play(st, "e5", "d6");
  assert.equal(san, "exd6");
  assert.equal(st.board[sq("d6")], "wP");
  assert.equal(st.board[sq("d5")], null, "the bypassed pawn is removed");
});

test("en passant (Black): captures the pawn and the SAN is exd3", () => {
  const st = customState(
    { e4: "bP", d2: "wP", e1: "wK", e8: "bK" }, "w");
  play(st, "d2", "d4");
  assert.equal(st.ep, sq("d3"));
  const { san } = play(st, "e4", "d3");
  assert.equal(san, "exd3");
  assert.equal(st.board[sq("d3")], "bP");
  assert.equal(st.board[sq("d4")], null);
});

test("en passant expires if it is not taken on the very next move", () => {
  const st = customState(
    { e5: "wP", d7: "bP", g1: "wN", e1: "wK", e8: "bK" }, "b");
  play(st, "d7", "d5");
  play(st, "g1", "f3");
  assert.equal(st.ep, -1);
  assert.equal(legalMoves(st, "w").some((m) => m.ep), false);
});

test("double pawn push sets the ep target; any other move clears it", () => {
  const st = initialState();
  play(st, "e2", "e4");
  assert.equal(st.ep, sq("e3"));
  play(st, "e7", "e5");
  assert.equal(st.ep, sq("e6"));
  play(st, "g1", "f3");
  assert.equal(st.ep, -1);
});

/* ---------- promotion ---------- */

test("promotion to all four pieces, with =Q/=R/=B/=N SAN suffixes", () => {
  const st = customState({ a7: "wP", e1: "wK", e8: "bK" }, "w");
  const promos = legalMoves(st, "w").filter((m) => m.from === sq("a7"));
  assert.deepEqual(promos.map((m) => m.promo).sort(), ["B", "N", "Q", "R"]);
  // Q and R on a8 check the king on e8 down the 8th rank (+ suffix);
  // B and N do not.
  assert.deepEqual(
    promos.map((m) => toSAN(st, m)).sort(),
    ["a8=B", "a8=N", "a8=Q+", "a8=R+"]);
});

test("promotion by capture has file + x + =Q SAN", () => {
  const st = customState({ b7: "wP", a8: "bR", e1: "wK", e8: "bK" }, "w");
  const { san } = play(st, "b7", "a8", "Q");
  // The new queen on a8 checks the king on e8 down the 8th rank.
  assert.equal(san, "bxa8=Q+");
  assert.equal(st.board[sq("a8")], "wQ");
});

test("promotion replaces the pawn on the board and unmake restores it", () => {
  const st = customState({ a7: "wP", e1: "wK", e8: "bK" }, "w");
  const before = snapshot(st);
  play(st, "a7", "a8", "N");
  assert.equal(st.board[sq("a8")], "wN");
  unmakeMove(st);
  assert.equal(snapshot(st), before);
  assert.equal(st.board[sq("a7")], "wP");
});

/* ---------- draws ---------- */

test("threefold repetition: same position three times is a draw", () => {
  const st = initialState();
  st.posCounts[positionKey(st)] = 1;
  play(st, "g1", "f3");
  play(st, "g8", "f6");
  play(st, "f3", "g1");
  play(st, "f6", "g8");
  assert.equal(gameResult(st), null, "second occurrence is not yet a draw");
  play(st, "g1", "f3");
  play(st, "g8", "f6");
  play(st, "f3", "g1");
  play(st, "f6", "g8");
  assert.deepEqual(gameResult(st), { result: "draw", reason: "repetition" });
});

test("fifty-move rule: halfmove 100 is a draw", () => {
  const st = customState(
    { e1: "wK", e8: "bK", a1: "wR", a8: "bR" }, "w",
    { K: false, Q: false, k: false, q: false }, -1, 100);
  assert.deepEqual(gameResult(st), { result: "draw", reason: "fifty" });
});

test("fifty-move rule: halfmove 99 is not yet a draw", () => {
  const st = customState(
    { e1: "wK", e8: "bK", a1: "wR", a8: "bR" }, "w",
    { K: false, Q: false, k: false, q: false }, -1, 99);
  assert.equal(gameResult(st), null);
});

test("insufficient material: K vs K, K+N vs K, K+B vs K are draws", () => {
  assert.equal(insufficientMaterial(customState({ e1: "wK", e8: "bK" }).board), true);
  assert.equal(insufficientMaterial(customState({ e1: "wK", e8: "bK", g1: "wN" }).board), true);
  assert.equal(insufficientMaterial(customState({ e1: "wK", e8: "bK", c4: "wB" }).board), true);
  // A rook or queen can still mate, and two knights (one each side)
  // are not in the engine's insufficient list.
  assert.equal(insufficientMaterial(customState({ e1: "wK", e8: "bK", a1: "wR" }).board), false);
  assert.equal(insufficientMaterial(customState({ e1: "wK", e8: "bK", d1: "wQ" }).board), false);
  assert.equal(insufficientMaterial(customState({ e1: "wK", e8: "bK", g1: "wN", g8: "bN" }).board), false);
  // A pawn can always promote, so it is never insufficient.
  assert.equal(insufficientMaterial(customState({ e1: "wK", e8: "bK", a2: "wP" }).board), false);
});

test("insufficient material: K+B vs K+B is a draw only on same-colour bishops", () => {
  // c4 (row 4 + col 2 = 6, even) and f7 (row 1 + col 5 = 6, even).
  const same = customState({ e1: "wK", e8: "bK", c4: "wB", f7: "bB" });
  assert.equal(insufficientMaterial(same.board), true);
  assert.deepEqual(gameResult(same), { result: "draw", reason: "material" });
  // c4 (even) and g7 (row 1 + col 6 = 7, odd): opposite colours.
  const opposite = customState({ e1: "wK", e8: "bK", c4: "wB", g7: "bB" });
  assert.equal(insufficientMaterial(opposite.board), false);
  assert.equal(gameResult(opposite), null);
});

/* ---------- hint ---------- */

test("hint returns a legal White move on White's turn", () => {
  const st = initialState();
  const hint = bestHintMove(st);
  assert.ok(hint, "a hint should exist from the start position");
  assert.ok(st.board[hint.from].startsWith("w"), "hint must start on a White piece");
  const legal = legalMoves(st, "w");
  assert.ok(legal.some((m) => m.from === hint.from && m.to === hint.to && m.promo === hint.promo),
    "hint must be one of White's legal moves");
});

// The hint used to be White-only (Dec 7, 2026, two-player mode):
// it now belongs to the side to move, so after 1. e4 it returns a
// legal Black move instead of null. Computer mode still only asks
// on White's turn — the state owner enforces that, not the engine.
test("hint returns a legal Black move on Black's turn", () => {
  const st = initialState();
  play(st, "e2", "e4");
  assert.equal(st.turn, "b");
  const hint = bestHintMove(st);
  assert.ok(hint, "a hint should exist on Black's turn too");
  assert.ok(st.board[hint.from].startsWith("b"), "hint must start on a Black piece");
  const legal = legalMoves(st, "b");
  assert.ok(legal.some((m) => m.from === hint.from && m.to === hint.to && m.promo === hint.promo),
    "hint must be one of Black's legal moves");
});

test("hint returns null when White is checkmated", () => {
  const st = foolsMateEnd();
  assert.equal(bestHintMove(st), null);
});

/* ---------- computer move ---------- */

test("chooseComputerMove returns a legal move at every level (deterministic random)", () => {
  for (const level of ["easy", "medium", "hard", "expert"]) {
    const st = initialState();
    // 0.99 forces the mistake branch on easy/medium; 0.0 never mistakes.
    for (const r of [0.99, 0.0]) {
      const m = chooseComputerMove(st, level, () => r);
      assert.ok(m, `${level} should return a move`);
      const legal = legalMoves(st, st.turn);
      assert.ok(legal.some((x) => x.from === m.from && x.to === m.to && x.promo === m.promo),
        `${level} (random=${r}) returned an illegal move`);
    }
  }
});

test("chooseComputerMove on Easy can deliberately pick a non-best move", () => {
  const st = initialState();
  const ranked = searchRoot(st, 1);
  // First random call (< 0.35) triggers the mistake; the second
  // (0.99) reaches the bottom of the mistake pool.
  let calls = 0;
  const m = chooseComputerMove(st, "easy", () => [0.1, 0.99][calls++]);
  assert.ok(m);
  assert.notDeepEqual(
    { from: m.from, to: m.to, promo: m.promo },
    { from: ranked[0].move.from, to: ranked[0].move.to, promo: ranked[0].move.promo },
    "a forced mistake should not be the best move");
});

test("chooseComputerMove returns null when the side to move is checkmated", () => {
  const st = foolsMateEnd();
  assert.equal(chooseComputerMove(st, "hard", () => 0), null);
});

/* ---------- SAN ---------- */

test("toSAN disambiguation by file: Nbc3 and Ndc3", () => {
  const st = customState({ b1: "wN", d1: "wN", e1: "wK", e8: "bK" }, "w");
  const fromB1 = legalMoves(st, "w").find((m) => m.from === sq("b1") && m.to === sq("c3"));
  const fromD1 = legalMoves(st, "w").find((m) => m.from === sq("d1") && m.to === sq("c3"));
  assert.equal(toSAN(st, fromB1), "Nbc3");
  assert.equal(toSAN(st, fromD1), "Ndc3");
});

test("toSAN disambiguation by rank: N2d4 and N6d4", () => {
  const st = customState({ e2: "wN", e6: "wN", a1: "wK", h8: "bK" }, "w");
  const fromE2 = legalMoves(st, "w").find((m) => m.from === sq("e2") && m.to === sq("d4"));
  const fromE6 = legalMoves(st, "w").find((m) => m.from === sq("e6") && m.to === sq("d4"));
  assert.equal(toSAN(st, fromE2), "N2d4");
  assert.equal(toSAN(st, fromE6), "N6d4");
});

test("toSAN disambiguation by full square when file and rank both clash: Qa1e1", () => {
  // Black king on g8: not in check from any queen before or after
  // the move (h8 would already be in check from the queen on h1).
  const st = customState({ a1: "wQ", a5: "wQ", h1: "wQ", b8: "wK", g8: "bK" }, "w");
  const m = legalMoves(st, "w").find((x) => x.from === sq("a1") && x.to === sq("e1"));
  assert.equal(toSAN(st, m), "Qa1e1");
});

test("toSAN check suffix + and mate suffix #", () => {
  const st = customState({ d1: "wQ", e1: "wK", e8: "bK" }, "w");
  const check = legalMoves(st, "w").find((m) => m.from === sq("d1") && m.to === sq("h5"));
  assert.equal(toSAN(st, check), "Qh5+");
  const mateSt = initialState();
  play(mateSt, "f2", "f3");
  play(mateSt, "e7", "e5");
  play(mateSt, "g2", "g4");
  const mate = legalMoves(mateSt, "b").find((m) => m.from === sq("d8") && m.to === sq("h4"));
  assert.equal(toSAN(mateSt, mate), "Qh4#");
});

test("toSAN pawn moves: quiet e4, capture exd5, plain knight Nf3", () => {
  const st = initialState();
  const e4 = legalMoves(st, "w").find((m) => m.from === sq("e2") && m.to === sq("e4"));
  assert.equal(toSAN(st, e4), "e4");
  const nf3 = legalMoves(st, "w").find((m) => m.from === sq("g1") && m.to === sq("f3"));
  assert.equal(toSAN(st, nf3), "Nf3");
  const cap = customState({ e4: "wP", d5: "bP", e1: "wK", e8: "bK" }, "w");
  const exd5 = legalMoves(cap, "w").find((m) => m.from === sq("e4") && m.to === sq("d5"));
  assert.equal(toSAN(cap, exd5), "exd5");
});

/* ---------- evaluation ---------- */

test("evaluate is 0 at the start and symmetric under mirroring", () => {
  assert.equal(evaluate(initialState()), 0);
  // A position and its colour-swapped mirror must negate exactly:
  // the PST is mirrored for Black the same way the board is.
  const a = customState({ e4: "wQ", d5: "bN", a2: "wP", h7: "bP", e1: "wK", e8: "bK" });
  const mirror = customState({});
  for (let s = 0; s < 64; s++) {
    const p = a.board[s];
    if (!p) continue;
    const ms = (7 - rowOf(s)) * 8 + colOf(s);
    mirror.board[ms] = (p[0] === "w" ? "b" : "w") + p[1];
  }
  assert.equal(evaluate(mirror), -evaluate(a));
  // Material dominates: a lone queen up is worth about a queen.
  const upQueen = customState({ e4: "wQ", e1: "wK", e8: "bK" });
  assert.ok(evaluate(upQueen) > VALUES.Q - 100);
  assert.ok(evaluate(upQueen) < VALUES.Q + 100);
});

/* ---------- make/unmake round-trips ---------- */

test("make/unmake round-trip over an opening line with castling restores everything", () => {
  const st = initialState();
  const before = snapshot(st);
  play(st, "e2", "e4");
  play(st, "e7", "e5");
  play(st, "g1", "f3");
  play(st, "b8", "c6");
  play(st, "f1", "c4");
  play(st, "g8", "f6");
  play(st, "e1", "g1"); // O-O
  assert.equal(st.halfmove, 5, "two pawn moves reset the clock, then 5 quiet plies");
  assert.equal(st.castling.K, false);
  for (let i = 0; i < 7; i++) unmakeMove(st);
  assert.equal(snapshot(st), before);
});

test("make/unmake round-trip over an en passant capture restores everything", () => {
  const st = customState(
    { e5: "wP", d7: "bP", e1: "wK", e8: "bK" }, "b");
  const before = snapshot(st);
  play(st, "d7", "d5");
  play(st, "e5", "d6");
  assert.equal(st.board[sq("d5")], null);
  unmakeMove(st);
  unmakeMove(st);
  assert.equal(snapshot(st), before);
});

test("unmakeMove on an empty history is a safe no-op", () => {
  const st = initialState();
  const before = snapshot(st);
  unmakeMove(st);
  assert.equal(snapshot(st), before);
});

test("halfmove clock: pawn moves and captures reset it, quiet moves count up", () => {
  const st = initialState();
  play(st, "e2", "e4");
  assert.equal(st.halfmove, 0);
  play(st, "e7", "e5");
  assert.equal(st.halfmove, 0);
  play(st, "g1", "f3");
  assert.equal(st.halfmove, 1);
  play(st, "b8", "c6");
  assert.equal(st.halfmove, 2);
  play(st, "f3", "e5"); // Nxe5: a capture resets the clock
  assert.equal(st.halfmove, 0);
});

/* ---------- isAttacked ---------- */

test("isAttacked by pawns: White attacks up, Black attacks down", () => {
  const bd = customState({ e4: "wP", e5: "bP" }).board;
  assert.equal(isAttacked(bd, sq("d5"), "w"), true);
  assert.equal(isAttacked(bd, sq("f5"), "w"), true);
  assert.equal(isAttacked(bd, sq("e5"), "w"), false, "pawns do not attack straight ahead");
  assert.equal(isAttacked(bd, sq("d4"), "b"), true);
  assert.equal(isAttacked(bd, sq("f4"), "b"), true);
  assert.equal(isAttacked(bd, sq("d5"), "b"), false, "a black pawn does not attack backwards");
});

test("isAttacked by knights and kings", () => {
  const bd = customState({ e4: "wN", a1: "wK" }).board;
  for (const target of ["d6", "f6", "g5", "g3", "f2", "d2", "c3", "c5"]) {
    assert.equal(isAttacked(bd, sq(target), "w"), true, `knight on e4 attacks ${target}`);
  }
  assert.equal(isAttacked(bd, sq("e5"), "w"), false);
  assert.equal(isAttacked(bd, sq("a2"), "w"), true, "king on a1 attacks a2");
  assert.equal(isAttacked(bd, sq("b2"), "w"), true);
  assert.equal(isAttacked(bd, sq("b1"), "w"), true);
  assert.equal(isAttacked(bd, sq("c1"), "w"), false, "king reaches only one square");
});

test("isAttacked by sliding pieces, and a piece blocks the ray", () => {
  // Bishop on c4 sees g8 along the diagonal — until a pawn steps in.
  const open = customState({ c4: "wB" }).board;
  assert.equal(isAttacked(open, sq("g8"), "w"), true);
  assert.equal(isAttacked(open, sq("b5"), "w"), true);
  const blocked = customState({ c4: "wB", e6: "wP" }).board;
  assert.equal(isAttacked(blocked, sq("g8"), "w"), false, "own pawn blocks the diagonal");
  assert.equal(isAttacked(blocked, sq("e6"), "w"), true, "the blocking square itself is attacked");
  // Rook on a1 sees a8 down the open file; a pawn on a5 blocks it.
  const rookOpen = customState({ a1: "wR" }).board;
  assert.equal(isAttacked(rookOpen, sq("a8"), "w"), true);
  const rookBlocked = customState({ a1: "wR", a5: "bP" }).board;
  assert.equal(isAttacked(rookBlocked, sq("a8"), "w"), false);
  assert.equal(isAttacked(rookBlocked, sq("a5"), "w"), true);
  // Queen attacks on both diagonals and lines.
  const queen = customState({ d4: "wQ" }).board;
  assert.equal(isAttacked(queen, sq("d8"), "w"), true);
  assert.equal(isAttacked(queen, sq("h4"), "w"), true);
  assert.equal(isAttacked(queen, sq("a7"), "w"), true);
  assert.equal(isAttacked(queen, sq("e6"), "w"), false);
});

/* ---------- legalMoves king safety ---------- */

test("legalMoves never leaves the mover's king in check (pinned rook)", () => {
  // White rook on e2 is pinned to the king on e1 by the black rook.
  const st = customState(
    { e1: "wK", e2: "wR", e8: "bR", a8: "bK" }, "w");
  const rookMoves = legalMoves(st, "w").filter((m) => m.from === sq("e2"));
  assert.ok(rookMoves.length > 0, "the pinned rook still has moves");
  for (const m of rookMoves) {
    assert.equal(colOf(m.to), 4, `pinned rook may only stay on the e-file (got ${squareName(m.to)})`);
  }
  // It may slide up the file or capture the pinner, but not step aside.
  assert.ok(rookMoves.some((m) => m.to === sq("e3")));
  assert.ok(rookMoves.some((m) => m.to === sq("e8") && m.captured === "R"));
  assert.equal(rookMoves.some((m) => m.to === sq("d2")), false);
});

test("findKing and inCheck agree with the board", () => {
  const st = initialState();
  assert.equal(findKing(st.board, "w"), sq("e1"));
  assert.equal(findKing(st.board, "b"), sq("e8"));
  assert.equal(inCheck(st.board, "w"), false);
  assert.equal(inCheck(st.board, "b"), false);
  const mated = foolsMateEnd();
  assert.equal(inCheck(mated.board, "w"), true);
  assert.equal(inCheck(mated.board, "b"), false);
  assert.equal(findKing(customState({}).board, "w"), -1, "no king on the board");
});

/* ---------- move generation details ---------- */

test("genPseudo with capturesOnly returns captures only", () => {
  const st = customState({ e4: "wP", d5: "bP", e1: "wK", e8: "bK" }, "w");
  const caps = genPseudo(st, "w", true);
  assert.equal(caps.length, 1);
  assert.equal(caps[0].captured, "P");
  assert.equal(caps[0].to, sq("d5"));
  // Without the flag the same position also has the quiet push and
  // the king's five moves.
  assert.equal(genPseudo(st, "w", false).length, 7);
  // No captures exist at the start, so capturesOnly is empty there.
  assert.equal(genPseudo(initialState(), "w", true).length, 0);
});

test("orderMoves: captures first (MVV-LVA), then promotions", () => {
  const moves = [
    { from: 0, to: 1, piece: "N", captured: "P", promo: null },
    { from: 0, to: 1, piece: "P", captured: "Q", promo: null },
    { from: 0, to: 1, piece: "P", captured: null, promo: "Q" },
    { from: 0, to: 1, piece: "R", captured: "Q", promo: null },
  ];
  orderMoves(moves);
  // Pawn takes queen (most valuable victim, least valuable attacker)
  // beats rook takes queen; both beat knight takes pawn; the quiet
  // promotion comes last.
  assert.deepEqual(
    moves.map((m) => `${m.piece}x${m.captured || "-"}${m.promo ? "=" + m.promo : ""}`),
    ["PxQ", "RxQ", "NxP", "Px-=Q"]);
});

/* ---------- search ---------- */

test("search: a checkmated side scores near -MATE_SCORE", () => {
  const st = foolsMateEnd();
  const sc = search(st, 2, -CONFIG.SEARCH_WINDOW, CONFIG.SEARCH_WINDOW);
  assert.ok(sc <= -CONFIG.MATE_SCORE + 10, `expected a mate score, got ${sc}`);
});

test("search: stalemate scores 0", () => {
  const st = customState({ h8: "bK", f7: "wK", g6: "wQ" }, "b");
  assert.equal(search(st, 2, -CONFIG.SEARCH_WINDOW, CONFIG.SEARCH_WINDOW), 0);
});

test("searchRoot returns every legal move, sorted best-first", () => {
  const st = initialState();
  const ranked = searchRoot(st, 2);
  assert.equal(ranked.length, 20);
  for (let i = 1; i < ranked.length; i++) {
    assert.ok(ranked[i - 1].score >= ranked[i].score, "scores must not increase down the list");
  }
  const legal = legalMoves(st, "w");
  for (const { move } of ranked) {
    assert.ok(legal.some((m) => m.from === move.from && m.to === move.to && m.promo === move.promo));
  }
});

test("qsearch on a quiet position returns the static evaluation", () => {
  const st = initialState();
  assert.equal(qsearch(st, -CONFIG.SEARCH_WINDOW, CONFIG.SEARCH_WINDOW, 0), 0);
  const upQueen = customState({ e4: "wQ", e1: "wK", e8: "bK" }, "w");
  const sc = qsearch(upQueen, -CONFIG.SEARCH_WINDOW, CONFIG.SEARCH_WINDOW, 0);
  assert.ok(sc > VALUES.Q - 100, `expected about a queen up, got ${sc}`);
});

/* ---------- position keys & game over ---------- */

test("positionKey: identical positions match; turn, rights and ep change it", () => {
  assert.equal(positionKey(initialState()), positionKey(initialState()));
  const st = initialState();
  const startKey = positionKey(st);
  play(st, "e2", "e4");
  assert.notEqual(positionKey(st), startKey, "side to move + pieces changed");
  const withRights = customState(
    { e1: "wK", h1: "wR", e8: "bK" }, "w", { K: true, Q: false, k: false, q: false });
  const withoutRights = customState(
    { e1: "wK", h1: "wR", e8: "bK" }, "w", { K: false, Q: false, k: false, q: false });
  assert.notEqual(positionKey(withRights), positionKey(withoutRights));
  const noRights = { K: false, Q: false, k: false, q: false };
  const withEp = customState({ e5: "wP", e8: "bK", e1: "wK" }, "b", noRights, sq("d6"));
  const withoutEp = customState({ e5: "wP", e8: "bK", e1: "wK" }, "b", noRights);
  assert.notEqual(positionKey(withEp), positionKey(withoutEp));
});

test("gameResult is null in the starting position", () => {
  const st = initialState();
  st.posCounts[positionKey(st)] = 1;
  assert.equal(gameResult(st), null);
});

test("CONFIG engine caps are the values the contract freezes", () => {
  assert.equal(CONFIG.MATE_SCORE, 100000);
  assert.equal(CONFIG.SEARCH_WINDOW, 1000000);
  assert.equal(CONFIG.QSEARCH_MAX_PLY, 6);
  assert.equal(CONFIG.MISTAKE_POOL_MAX_CP, 300);
  assert.equal(CONFIG.HINT_DEPTH, 3);
  assert.equal(CONFIG.FIFTY_MOVE_PLIES, 100);
  assert.deepEqual(CONFIG.LEVELS, {
    easy: { depth: 1, mistakeRate: 0.35, mistakePool: 6 },
    medium: { depth: 2, mistakeRate: 0.12, mistakePool: 3 },
    hard: { depth: 3, mistakeRate: 0, mistakePool: 0 },
    expert: { depth: 4, mistakeRate: 0, mistakePool: 0 },
  });
  assert.equal(Object.isFrozen(CONFIG), true);
});
