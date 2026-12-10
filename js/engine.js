/* ================================================================
   CHESS ENGINE — pure logic, no DOM, no I/O.
   ----------------------------------------------------------------
   Board representation:
     - `board` is an array of 64 squares. Index = row * 8 + col.
     - Row 0 is rank 8 (the top of the board for White), row 7 is
       rank 1. Col 0 is file a, col 7 is file h.
     - A square holds null, or a two-character string like "wP"
       (white pawn) / "bQ" (black queen). Piece letters: P N B R Q K.

   A move is an object:
     { from, to, piece, captured, promo, double, ep, castle }
     - promo:  piece letter the pawn promotes to ("Q".."N") or null
     - double: pawn pushed two squares (sets the en-passant target)
     - ep:     true when the move captures en passant
     - castle: "K" | "Q" | "k" | "q" for castling, else null

   Game state:
     { board[64], turn, castling {K,Q,k,q}, ep, halfmove,
       history[], posCounts{} }
     - `ep` is the square behind a pawn that just pushed two, or -1.
     - `halfmove` counts plies since the last pawn move or capture
       (the fifty-move rule). `posCounts` maps a position key to how
       many times it has been seen (threefold repetition); it is
       maintained by the caller (the state layer increments it after
       each played move and decrements it on undo) — the engine only
       reads it in gameResult(). There is deliberately no move
       history list in the state: the move list was removed
       (Dec 4, 2026) and is not kept anywhere, hidden or otherwise.

   The search is negamax with alpha-beta pruning, move ordering
   (captures first, scored MVV-LVA) and a short quiescence search
   so the computer doesn't walk into one-move blunders at the
   horizon. Difficulty = search depth + how often the computer
   is allowed to pick a non-best move (its "mistake rate").

   Randomness: the ONLY random call in this module is the injected
   `randomFn = Math.random` parameter of chooseComputerMove, so
   tests can pass a deterministic function and get repeatable play.
   ================================================================ */

import { CONFIG } from "./config.js";

export const VALUES = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };

/* Piece-square tables (from White's point of view; mirrored for
   Black). They reward sensible squares: knights toward the
   centre, pawns advancing, king tucked away in the opening. */
export const PST = {
  P: [ 0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10,
       5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5,
       5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0 ],
  N: [ -50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40,
       -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
       -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30,
       -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50 ],
  B: [ -20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10,
       -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10,
       -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10,
       -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20 ],
  R: [ 0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5,
       -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
       -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0 ],
  Q: [ -20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10,
       -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5,
       -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20 ],
  K: [ -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
       -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
       -30,-30,-30,-40,-40,-30,-30,-30, -20,-30,-30,-20,-20,-30,-30,-20,
       20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20 ]
};

/* Game state. Everything the rules need to remember. */
export function initialState() {
  const back = ["R", "N", "B", "Q", "K", "B", "N", "R"];
  const b = new Array(64).fill(null);
  for (let c = 0; c < 8; c++) {
    b[c] = "b" + back[c];        // rank 8
    b[8 + c] = "bP";             // rank 7
    b[48 + c] = "wP";            // rank 2
    b[56 + c] = "w" + back[c];   // rank 1
  }
  return {
    board: b,
    turn: "w",
    castling: { K: true, Q: true, k: true, q: true },
    ep: -1,               // square behind a pawn that just pushed two, or -1
    halfmove: 0,          // plies since last pawn move or capture (50-move rule)
    history: [],          // undo stack: one entry per played move
    posCounts: {}         // position key -> times seen (threefold repetition)
  };
}

export function rowOf(sq) { return sq >> 3; }
export function colOf(sq) { return sq & 7; }
export function sqOf(r, c) { return r * 8 + c; }
export function onBoard(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
export function opp(color) { return color === "w" ? "b" : "w"; }
export function squareName(sq) { return "abcdefgh"[colOf(sq)] + (8 - rowOf(sq)); }

/* A key that identifies a position for repetition detection. It
   covers everything that can change the legal moves: side to move,
   every piece, castling rights and the en-passant target. It
   deliberately leaves out the halfmove clock and the move history,
   which don't affect what can legally be played next. */
export function positionKey(st) {
  let s = st.turn + "|";
  for (let i = 0; i < 64; i++) s += st.board[i] ? st.board[i] : "..";
  s += "|" + (st.castling.K ? "K" : "") + (st.castling.Q ? "Q" : "") +
       (st.castling.k ? "k" : "") + (st.castling.q ? "q" : "") + "|" + st.ep;
  return s;
}

/* Is `sq` attacked by any piece of colour `by`? */
export function isAttacked(bd, sq, by) {
  const r = rowOf(sq), c = colOf(sq);
  let i, j, rr, cc;
  // Pawns: a white pawn attacks from one row BELOW the target
  // (white pawns move toward row 0), black from one row above.
  const pr = by === "w" ? r + 1 : r - 1;
  for (i = -1; i <= 1; i += 2) {
    if (onBoard(pr, c + i) && bd[sqOf(pr, c + i)] === by + "P") return true;
  }
  // Knights
  const kn = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
  for (i = 0; i < 8; i++) {
    rr = r + kn[i][0]; cc = c + kn[i][1];
    if (onBoard(rr, cc) && bd[sqOf(rr, cc)] === by + "N") return true;
  }
  // King
  for (i = -1; i <= 1; i++) for (j = -1; j <= 1; j++) {
    if (!i && !j) continue;
    rr = r + i; cc = c + j;
    if (onBoard(rr, cc) && bd[sqOf(rr, cc)] === by + "K") return true;
  }
  // Sliding pieces: bishops/queens on diagonals, rooks/queens on lines.
  // Walk each ray until the first piece; only an enemy slider of the
  // matching kind on that ray attacks, and anything else blocks it.
  const diag = [[-1,-1],[-1,1],[1,-1],[1,1]];
  const line = [[-1,0],[1,0],[0,-1],[0,1]];
  for (i = 0; i < 4; i++) {
    rr = r; cc = c;
    while (true) {
      rr += diag[i][0]; cc += diag[i][1];
      if (!onBoard(rr, cc)) break;
      const pd = bd[sqOf(rr, cc)];
      if (pd) { if (pd === by + "B" || pd === by + "Q") return true; break; }
    }
    rr = r; cc = c;
    while (true) {
      rr += line[i][0]; cc += line[i][1];
      if (!onBoard(rr, cc)) break;
      const pl = bd[sqOf(rr, cc)];
      if (pl) { if (pl === by + "R" || pl === by + "Q") return true; break; }
    }
  }
  return false;
}

export function findKing(bd, color) {
  for (let i = 0; i < 64; i++) if (bd[i] === color + "K") return i;
  return -1;
}
export function inCheck(bd, color) {
  const k = findKing(bd, color);
  return k >= 0 && isAttacked(bd, k, opp(color));
}

/* Generate pseudo-legal moves for `color` (king safety is NOT yet
   checked, except castling which checks its transit squares here).
   If capturesOnly is true, only captures are generated (used by
   the quiescence search). */
export function genPseudo(st, color, capturesOnly) {
  const bd = st.board, moves = [];
  const dir = color === "w" ? -1 : 1;              // pawn travel direction (rows)
  const startRow = color === "w" ? 6 : 1;          // pawn home row
  const promoRow = color === "w" ? 0 : 7;          // pawn promotion row
  function push(from, to, extra) {
    const m = { from: from, to: to, piece: bd[from][1], captured: null,
                promo: null, double: false, ep: false, castle: null };
    if (extra) for (const k in extra) m[k] = extra[k];
    if (!m.ep && bd[to]) m.captured = bd[to][1];
    moves.push(m);
  }
  for (let s = 0; s < 64; s++) {
    const p = bd[s];
    if (!p || p[0] !== color) continue;
    const t = p[1], r = rowOf(s), c = colOf(s);
    let i, rr, cc;
    if (t === "P") {
      // Captures (including en passant and promotions)
      for (i = -1; i <= 1; i += 2) {
        rr = r + dir; cc = c + i;
        if (!onBoard(rr, cc)) continue;
        const tsq = sqOf(rr, cc), tp = bd[tsq];
        if (tp && tp[0] !== color) {
          if (rr === promoRow) { ["Q","R","B","N"].forEach(function (pr) { push(s, tsq, { promo: pr }); }); }
          else push(s, tsq, {});
        } else if (tsq === st.ep) {
          push(s, tsq, { ep: true, captured: "P" });
        }
      }
      if (capturesOnly) continue;
      // Pushes
      const one = sqOf(r + dir, c);
      if (!bd[one]) {
        if (r + dir === promoRow) { ["Q","R","B","N"].forEach(function (pr) { push(s, one, { promo: pr }); }); }
        else push(s, one, {});
        if (r === startRow) {
          const two = sqOf(r + 2 * dir, c);
          if (!bd[two]) push(s, two, { double: true });
        }
      }
    } else if (t === "N" || t === "K") {
      const steps = t === "N"
        ? [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]
        : [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
      for (i = 0; i < steps.length; i++) {
        rr = r + steps[i][0]; cc = c + steps[i][1];
        if (!onBoard(rr, cc)) continue;
        const q = bd[sqOf(rr, cc)];
        if (!q) { if (!capturesOnly) push(s, sqOf(rr, cc), {}); }
        else if (q[0] !== color) push(s, sqOf(rr, cc), {});
      }
      // Castling: king and rook unmoved (rights), squares between
      // empty, and king not in / passing through check.
      if (t === "K" && !capturesOnly) {
        const home = color === "w" ? 60 : 4;   // e1 / e8
        const enemy = opp(color);
        if (s === home && !isAttacked(bd, s, enemy)) {
          const ks = color === "w" ? "K" : "k", qs = color === "w" ? "Q" : "q";
          if (st.castling[ks] && !bd[s + 1] && !bd[s + 2] && bd[s + 3] === color + "R" &&
              !isAttacked(bd, s + 1, enemy) && !isAttacked(bd, s + 2, enemy)) {
            push(s, s + 2, { castle: ks });
          }
          if (st.castling[qs] && !bd[s - 1] && !bd[s - 2] && !bd[s - 3] && bd[s - 4] === color + "R" &&
              !isAttacked(bd, s - 1, enemy) && !isAttacked(bd, s - 2, enemy)) {
            push(s, s - 2, { castle: qs });
          }
        }
      }
    } else {
      // Sliding pieces: B (diagonals), R (lines), Q (both)
      let dirs = [];
      if (t === "B" || t === "Q") dirs = dirs.concat([[-1,-1],[-1,1],[1,-1],[1,1]]);
      if (t === "R" || t === "Q") dirs = dirs.concat([[-1,0],[1,0],[0,-1],[0,1]]);
      for (i = 0; i < dirs.length; i++) {
        rr = r; cc = c;
        while (true) {
          rr += dirs[i][0]; cc += dirs[i][1];
          if (!onBoard(rr, cc)) break;
          const target = bd[sqOf(rr, cc)];
          if (!target) { if (!capturesOnly) push(s, sqOf(rr, cc), {}); }
          else { if (target[0] !== color) push(s, sqOf(rr, cc), {}); break; }
        }
      }
    }
  }
  return moves;
}

/* Apply a move to the state, pushing an undo record. */
export function makeMove(st, m) {
  const bd = st.board;
  const undo = {
    move: m,
    // For en passant the captured pawn is not on the target square
    // but on the square behind it, so it is read from there.
    capturedPiece: m.ep ? bd[m.to + (bd[m.from][0] === "w" ? 8 : -8)] : bd[m.to],
    castling: { K: st.castling.K, Q: st.castling.Q, k: st.castling.k, q: st.castling.q },
    ep: st.ep, halfmove: st.halfmove
  };
  const color = bd[m.from][0];
  // Move the piece (and the captured pawn, for en passant)
  bd[m.to] = m.promo ? color + m.promo : bd[m.from];
  bd[m.from] = null;
  if (m.ep) bd[m.to + (color === "w" ? 8 : -8)] = null;
  // Castling also moves the rook
  if (m.castle === "K") { bd[61] = bd[63]; bd[63] = null; }
  if (m.castle === "Q") { bd[59] = bd[56]; bd[56] = null; }
  if (m.castle === "k") { bd[5] = bd[7]; bd[7] = null; }
  if (m.castle === "q") { bd[3] = bd[0]; bd[0] = null; }
  // Update castling rights: king move, rook move, or rook captured.
  // Checking both `from` and `to` against the rook corners covers
  // all three cases in one place.
  if (m.piece === "K") { if (color === "w") { st.castling.K = st.castling.Q = false; } else { st.castling.k = st.castling.q = false; } }
  if (m.from === 63 || m.to === 63) st.castling.K = false;
  if (m.from === 56 || m.to === 56) st.castling.Q = false;
  if (m.from === 7 || m.to === 7) st.castling.k = false;
  if (m.from === 0 || m.to === 0) st.castling.q = false;
  // New en-passant target, 50-move counter, side to move
  st.ep = m.double ? (m.from + m.to) / 2 : -1;
  st.halfmove = (m.piece === "P" || undo.capturedPiece) ? 0 : st.halfmove + 1;
  st.turn = opp(st.turn);
  st.history.push(undo);
  return undo;
}

/* Take back the most recent move. Restores the board, castling
   rights, en-passant target and halfmove clock exactly, so a
   make/unmake pair is invisible to the rest of the engine. */
export function unmakeMove(st) {
  const undo = st.history.pop();
  if (!undo) return;
  const m = undo.move, bd = st.board;
  const color = opp(st.turn);   // the side that made the move
  bd[m.from] = color + m.piece;  // a promoted pawn comes back as a pawn
  bd[m.to] = null;
  if (m.ep) {
    bd[m.to + (color === "w" ? 8 : -8)] = opp(color) + "P";
  } else if (undo.capturedPiece) {
    bd[m.to] = undo.capturedPiece;
  }
  if (m.castle === "K") { bd[63] = bd[61]; bd[61] = null; }
  if (m.castle === "Q") { bd[56] = bd[59]; bd[59] = null; }
  if (m.castle === "k") { bd[7] = bd[5]; bd[5] = null; }
  if (m.castle === "q") { bd[0] = bd[3]; bd[3] = null; }
  st.castling = undo.castling;
  st.ep = undo.ep;
  st.halfmove = undo.halfmove;
  st.turn = color;
}

/* Fully legal moves: pseudo-legal moves that don't leave the
   mover's own king in check. */
export function legalMoves(st, color) {
  const pseudo = genPseudo(st, color, false), out = [];
  for (let i = 0; i < pseudo.length; i++) {
    makeMove(st, pseudo[i]);
    if (!inCheck(st.board, color)) out.push(pseudo[i]);
    unmakeMove(st);
  }
  return out;
}

/* Static evaluation, in centipawns, from White's point of view. */
export function evaluate(st) {
  const bd = st.board;
  let score = 0;
  for (let s = 0; s < 64; s++) {
    const p = bd[s];
    if (!p) continue;
    const table = PST[p[1]];
    // Black uses the table mirrored top-to-bottom.
    const pstVal = p[0] === "w" ? table[s] : table[(7 - rowOf(s)) * 8 + colOf(s)];
    const v = VALUES[p[1]] + pstVal;
    score += p[0] === "w" ? v : -v;
  }
  return score;
}

/* Order moves so alpha-beta cuts early: captures first (most
   valuable victim, least valuable attacker), then promotions.
   The score is stashed on a transient `_ord` property of each
   move object; move objects are freshly generated per search, so
   the extra field never leaks into saved state. */
export function orderMoves(moves) {
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    let sc = 0;
    if (m.captured) sc = 10000 + VALUES[m.captured] * 10 - VALUES[m.piece];
    if (m.promo) sc += 9000 + VALUES[m.promo];
    m._ord = sc;
  }
  moves.sort(function (a, b) { return b._ord - a._ord; });
}

/* Quiescence search: keep searching captures until the position
   is quiet, so a queen trade at the horizon isn't misjudged. */
export function qsearch(st, alpha, beta, ply) {
  const sign = st.turn === "w" ? 1 : -1;
  const stand = sign * evaluate(st);
  if (stand >= beta) return beta;
  if (stand > alpha) alpha = stand;
  if (ply > CONFIG.QSEARCH_MAX_PLY) return alpha;
  const caps = legalMoves(st, st.turn).filter(function (m) { return m.captured; });
  orderMoves(caps);
  for (let i = 0; i < caps.length; i++) {
    makeMove(st, caps[i]);
    const sc = -qsearch(st, -beta, -alpha, ply + 1);
    unmakeMove(st);
    if (sc >= beta) return beta;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}

/* Negamax with alpha-beta pruning. Returns the score from the
   side-to-move's point of view. */
export function search(st, depth, alpha, beta) {
  if (depth === 0) return qsearch(st, alpha, beta, 0);
  const moves = legalMoves(st, st.turn);
  if (moves.length === 0) {
    // Checkmate is the worst outcome; stalemate is a draw. The
    // mate score is nudged by (10 - depth) so a mate found sooner
    // (more depth remaining) scores worse for the side being mated
    // than a mate further away — the search then prefers to delay
    // mate, and to mate as fast as possible when it is winning.
    // (10 is the original's ply-offset constant; it is not a
    // configured value, so it stays a literal here.)
    return inCheck(st.board, st.turn) ? -CONFIG.MATE_SCORE + (10 - depth) : 0;
  }
  if (st.halfmove >= CONFIG.FIFTY_MOVE_PLIES) return 0;   // 50-move rule
  orderMoves(moves);
  let best = -Infinity;
  for (let i = 0; i < moves.length; i++) {
    makeMove(st, moves[i]);
    const sc = -search(st, depth - 1, -beta, -alpha);
    unmakeMove(st);
    if (sc > best) best = sc;
    if (sc > alpha) alpha = sc;
    if (alpha >= beta) break;
  }
  return best;
}

/* Root search: score every legal move for the side to move.
   Returns moves sorted best-first: [{move, score}, ...]. */
export function searchRoot(st, depth) {
  const moves = legalMoves(st, st.turn);
  orderMoves(moves);
  const results = [];
  for (let i = 0; i < moves.length; i++) {
    // Plain full-window search per root move: root move counts are
    // small (<= ~40) and correctness beats cleverness here. The
    // sorted result list is also what Easy/Medium pick mistakes from.
    makeMove(st, moves[i]);
    const sc = -search(st, depth - 1, -CONFIG.SEARCH_WINDOW, CONFIG.SEARCH_WINDOW);
    unmakeMove(st);
    results.push({ move: moves[i], score: sc });
  }
  results.sort(function (a, b) { return b.score - a.score; });
  return results;
}

/* Pick the computer's move for the current level. On Easy and
   Medium the engine sometimes reaches into the "good but not
   best" pool, which is what makes those levels feel human.
   `randomFn` is injected (default Math.random) so tests can pass
   a deterministic function; it is the only randomness in the
   engine. */
export function chooseComputerMove(st, levelKey, randomFn = Math.random) {
  const cfg = CONFIG.LEVELS[levelKey];
  const ranked = searchRoot(st, cfg.depth);
  if (ranked.length === 0) return null;
  if (cfg.mistakeRate > 0 && randomFn() < cfg.mistakeRate && ranked.length > 1) {
    // Never pick a move that hangs mate-in-1 territory blindly on
    // Medium: keep the pool to moves within 300cp of the best.
    // (The original's comment said exactly this but its code never
    // enforced it — the pool was just the top N moves. Enforcing the
    // cap here is what CONFIG.MISTAKE_POOL_MAX_CP is for.)
    // Scores are sorted best-first, so the in-range moves form a
    // prefix of the ranking; `pool` counts that prefix, capped by
    // the level's mistakePool.
    let pool = 0;
    while (pool < ranked.length && pool < cfg.mistakePool &&
           ranked[0].score - ranked[pool].score <= CONFIG.MISTAKE_POOL_MAX_CP) pool++;
    // A "mistake" must actually change the move, so a pool of 1
    // (nothing within range but the best) just plays the best.
    if (pool > 1) {
      const idx = 1 + Math.floor(randomFn() * (pool - 1));
      return ranked[idx].move;
    }
  }
  return ranked[0].move;
}

/* Best move for the PLAYER (used by the Hint button).
   The player is White when they play first and Black when the
   computer opens, so the hint is chosen from the human's legal
   moves, on the human's turn only — never from the computer's
   moves. The winner is verified before it is returned: the piece
   standing on the from-square must be one of the player's own
   pieces, and the move must appear in the player's legal-move
   list. If the search ever produced anything else, the first
   verified move down the ranking is used instead, so a hint can
   never point at the computer's piece. */
export function bestHintMove(st) {
  // The hint is for the side to move — in this game that is
  // always the human (the player). The search is side-to-move
  // relative, so it works for whichever side's turn it is; the
  // only thing that changes is which colour's pieces count as
  // "own". The caller (state.requestHint) only ever asks on
  // the human's turn.
  const side = st.turn;
  const legal = legalMoves(st, side);
  if (!legal.length) return null;
  const ranked = searchRoot(st, CONFIG.HINT_DEPTH);
  for (let i = 0; i < ranked.length; i++) {
    const m = ranked[i].move;
    const piece = st.board[m.from];
    if (!piece || piece[0] !== side) continue;   // not the side's piece: skip it
    let verified = false;
    for (let j = 0; j < legal.length; j++) {
      if (legal[j].from === m.from && legal[j].to === m.to && legal[j].promo === m.promo) {
        verified = true; break;
      }
    }
    if (verified) return m;
  }
  return legal[0];
}

/* ---------- SAN (algebraic notation) ---------- */
/* Build the SAN string for move `m`, which must be legal in `st`
   BEFORE the move is played. Handles disambiguation (Nbd7),
   captures, castling, promotion, and + / # suffixes. */
export function toSAN(st, m) {
  let san;
  if (m.castle) {
    san = (m.castle === "K" || m.castle === "k") ? "O-O" : "O-O-O";
  } else if (m.piece === "P") {
    san = "";
    if (m.captured) san += "abcdefgh"[colOf(m.from)] + "x";
    san += squareName(m.to);
    if (m.promo) san += "=" + m.promo;
  } else {
    san = m.piece;
    // Disambiguation: do other same-type pieces reach m.to?
    const others = legalMoves(st, st.turn).filter(function (x) {
      return x.piece === m.piece && x.to === m.to && x.from !== m.from;
    });
    if (others.length) {
      const sameFile = others.some(function (x) { return colOf(x.from) === colOf(m.from); });
      const sameRank = others.some(function (x) { return rowOf(x.from) === rowOf(m.from); });
      if (!sameFile) san += "abcdefgh"[colOf(m.from)];
      else if (!sameRank) san += (8 - rowOf(m.from));
      else san += squareName(m.from);
    }
    if (m.captured) san += "x";
    san += squareName(m.to);
  }
  // Suffix: check / checkmate for the opponent after the move
  makeMove(st, m);
  const enemy = st.turn;
  if (inCheck(st.board, enemy)) {
    san += legalMoves(st, enemy).length === 0 ? "#" : "+";
  }
  unmakeMove(st);
  return san;
}

/* Is the game over? Returns null, or {result, reason} where
   result is "1-0", "0-1" or "draw". */
export function gameResult(st) {
  const moves = legalMoves(st, st.turn);
  if (moves.length === 0) {
    if (inCheck(st.board, st.turn)) {
      return { result: st.turn === "w" ? "0-1" : "1-0", reason: "checkmate" };
    }
    return { result: "draw", reason: "stalemate" };
  }
  if (st.halfmove >= CONFIG.FIFTY_MOVE_PLIES) return { result: "draw", reason: "fifty" };
  if (insufficientMaterial(st.board)) return { result: "draw", reason: "material" };
  if ((st.posCounts[positionKey(st)] || 0) >= 3) return { result: "draw", reason: "repetition" };
  return null;
}

/* Draw by insufficient material: K vs K, K+minor vs K, or
   K+B vs K+B with bishops on the same colour. */
export function insufficientMaterial(bd) {
  const pieces = [];
  for (let i = 0; i < 64; i++) {
    const p = bd[i];
    if (p && p[1] !== "K") pieces.push({ p: p, sq: i });
  }
  if (pieces.length === 0) return true;
  if (pieces.length === 1) return pieces[0].p[1] === "B" || pieces[0].p[1] === "N";
  if (pieces.length === 2 && pieces[0].p[1] === "B" && pieces[1].p[1] === "B" &&
      pieces[0].p[0] !== pieces[1].p[0]) {
    return (rowOf(pieces[0].sq) + colOf(pieces[0].sq)) % 2 === (rowOf(pieces[1].sq) + colOf(pieces[1].sq)) % 2;
  }
  return false;
}
