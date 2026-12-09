// js/state.js — ChessGame, the ONE state owner.
//
// Everything the game remembers lives here: the engine position plus
// every field the original `ui` object held (language, level, flip,
// sound, selection, clocks, hints, captured pieces, …). Nothing
// else mutates game state — the view only reads it, the drag
// controller only asks it to move, and main only calls the explicit
// actions below. After every state-changing action the game notifies
// its subscribers, which is the single render entry point.
//
// Two extra fields beyond the contract's list, kept for the same
// reason the original kept them in `ui`: `dragFrom` / `dragHover`
// (which squares the drag highlights — the view renders them) and
// `statusMain` / `statusSub` (the two status lines — the original
// kept them in the DOM and set them without re-rendering; here the
// state owner holds the text and the view writes it surgically).

import { CONFIG } from "./config.js";
import {
  initialState, legalMoves, makeMove, unmakeMove, positionKey,
  squareName, toSAN, gameResult, inCheck, chooseComputerMove, bestHintMove
} from "./engine.js";
import { I18N, translate } from "./i18n.js";

export class ChessGame {
  // `audio` is an injected AudioPlayer (or null when the game runs
  // without sound, e.g. in a test): the game asks it to play, it
  // never builds audio hardware itself.
  constructor(audio) {
    this.audio = audio || null;
    this.engineState = initialState();
    this.engineState.posCounts[positionKey(this.engineState)] = 1;

    this.lang = this.readStoredLang();
    this.level = "medium";
    this.flipped = false;
    this.sound = true;
    this.selected = -1;          // selected square index, or -1
    this.selectedMoves = [];     // legal moves from the selected square
    this.lastMove = null;        // {from, to} for highlighting
    this.hintMove = null;        // {from, to} hint highlight, or null
    this.dragFrom = -1;          // square the dragged piece came from, or -1
    this.dragHover = -1;         // square currently under the pointer while dragging
    this.over = false;
    this.thinking = false;
    this.pendingPromo = null;    // moves awaiting a promotion choice
    this.resetConfirmOpen = false;  // Reset dialog is up: clocks pause while it is
    this.clocks = { w: 0, b: 0 };  // elapsed seconds per side
    this.clockStarted = false;
    this.hintsUsed = 0;
    this.hintSan = null;         // SAN + squares of the hint on show, so a
    this.hintFromTo = null;      // language switch can re-say it in the new language
    this.resultInfo = null;      // gameResult() of a finished game, for the same reason
    this.capturedByWhite = [];   // black pieces White has captured (letters)
    this.capturedByBlack = [];
    this.statusMain = "";
    this.statusSub = "";

    // Pending computer-move timers (ids from computerMoveSoon).
    // They must be cancellable: a player can hit New game or Undo
    // inside the ~380 ms thinking pause, and a timer left running
    // would later fire on a position that is no longer the
    // computer's turn — and play a move there. The original code
    // had no cancellation, so that race could corrupt a game.
    // (Reset never cancels: while the computer thinks, Reset does
    // nothing — see openResetConfirm.)
    this.computerTimers = [];

    this.listeners = new Set();

    // One tick per second: the side to move's clock runs — including
    // while the computer is thinking (its turn isn't over yet). The
    // tick notifies with kind "clock" so the view only refreshes the
    // clock readouts instead of re-rendering the whole board (which
    // would also dismiss the piece-name tooltip every second).
    // The tick must not keep a host process alive: in Node (unit
    // tests) the interval handle supports unref, in the browser it
    // does not, so the guard leaves browser behaviour untouched.
    const tick = setInterval(() => {
      if (!this.engineState) return;
      if (this.clockStarted && !this.over && !this.resetConfirmOpen) {
        this.clocks[this.engineState.turn] += 1;
      }
      this.notify("clock");
    }, CONFIG.CLOCK_TICK_MS);
    if (typeof tick.unref === "function") tick.unref();
  }

  // The view registers once; the game calls listeners after every
  // state-changing action (single render entry point). The `kind`
  // is "state" for a full re-render, "clock" for a clock-only tick.
  subscribe(fn) { this.listeners.add(fn); }
  notify(kind) {
    const k = kind || "state";
    this.listeners.forEach((fn) => fn(this, k));
  }

  t(key) { return translate(this.lang, key); }

  // The language choice persists across visits (the one stored
  // preference, as in the crossword and Sudoku games). The stored
  // value is only honoured when it names a language the game
  // actually has; anything else falls back to English.
  readStoredLang() {
    try {
      const saved = window.localStorage.getItem(CONFIG.LANG_STORAGE_KEY);
      return I18N[saved] ? saved : "en";
    } catch (e) { return "en"; }
  }
  persistLang(code) {
    try { window.localStorage.setItem(CONFIG.LANG_STORAGE_KEY, code); }
    catch (e) { /* storage unavailable: the choice just won't stick */ }
  }

  // The ONE input guard: every input action (tap, drag, hint, level
  // change mid-game…) goes through this, so there is exactly one
  // definition of "the player may not act right now". Undo is the
  // deliberate exception — it has its own guard, because undoing
  // after checkmate must still work (it reopens the game).
  // Only White is human, so Black's turn is blocked.
  isInputBlocked() {
    if (this.over || this.thinking || !!this.pendingPromo || this.resetConfirmOpen) return true;
    return this.engineState.turn !== "w";
  }

  setStatus(main, sub) {
    this.statusMain = main || "";
    this.statusSub = sub || "";
  }

  // The end-of-game message for a gameResult(), in the current
  // language. Kept separate so a language switch can re-say it.
  // Checkmate names the winner: you, or the computer.
  // Draws are the same either way.
  resultMessage(res) {
    if (res.result === "1-0") return this.t("youWin");
    if (res.result === "0-1") return this.t("computerWins");
    return this.t(res.reason === "stalemate" ? "drawStalemate" :
                 res.reason === "fifty" ? "drawFifty" :
                 res.reason === "material" ? "drawMaterial" : "drawRepetition");
  }

  // The status line for the side to move, in the current language:
  // White is "you" and Black is the computer thinking, with a
  // check variant for your turn. Every place that says whose turn
  // it is goes through here, so the wording can never disagree.
  turnStatus() {
    const st = this.engineState;
    if (st.turn === "b") return this.t("computerTurn");
    return inCheck(st.board, "w") ? this.t("yourTurnCheck") : this.t("yourTurn");
  }

  // The hint's second status line, re-said in the current
  // language: the hint is always White's.
  hintSubText() {
    if (!this.hintMove || !this.hintSan) return "";
    return this.t("hintText")(this.hintSan, this.hintFromTo);
  }

  // Re-say the status line in the current language after a switch:
  // the game itself, the clocks and any hint on the board are not
  // disturbed — only the words change. (A transient note such as
  // "New game…" is dropped here, exactly as the original did: only
  // the result, the turn and a live hint survive a switch.)
  refreshStatusText() {
    if (this.over && this.resultInfo) {
      this.setStatus(this.resultMessage(this.resultInfo), "");
      return;
    }
    this.setStatus(this.turnStatus(), this.hintSubText());
  }

  // ---------- Starting over ----------
  // Yes restarts from the starting position at the same level —
  // newGame() keeps the level and clears the captured pieces,
  // clocks and hints.
  newGame() {
    // A restart drops any computer reply still waiting: it belongs
    // to the old position, and its timer firing later would play a
    // move on the fresh board.
    this.cancelComputerMove();
    this.engineState = initialState();
    this.engineState.posCounts[positionKey(this.engineState)] = 1;
    this.selected = -1; this.selectedMoves = []; this.lastMove = null; this.hintMove = null;
    this.hintSan = null; this.hintFromTo = null; this.resultInfo = null;
    this.over = false; this.thinking = false; this.pendingPromo = null;
    this.clocks = { w: 0, b: 0 }; this.clockStarted = false; this.hintsUsed = 0;
    this.capturedByWhite = []; this.capturedByBlack = [];
    this.dragFrom = -1; this.dragHover = -1;
    this.resetConfirmOpen = false;
    // White moves first; you are White.
    this.setStatus(this.turnStatus(), this.t("gameStarted"));
    this.notify();
  }

  // ---------- Playing moves ----------
  // Record and play a fully-specified move for whoever's turn it
  // is, then refresh status / game-over handling.
  playMove(m) {
    const st = this.engineState;
    const san = toSAN(st, m);
    const mover = st.turn;
    makeMove(st, m);
    const key = positionKey(st);
    st.posCounts[key] = (st.posCounts[key] || 0) + 1;
    this.lastMove = { from: m.from, to: m.to };
    this.selected = -1; this.selectedMoves = []; this.hintMove = null;
    this.hintSan = null; this.hintFromTo = null;
    this.clockStarted = true;
    if (m.captured) {
      if (mover === "w") this.capturedByWhite.push(m.captured);
      else this.capturedByBlack.push(m.captured);
    }
    // Sound: check and checkmate outrank capture, capture outranks move.
    const res = gameResult(st);
    if (this.audio) {
      if (res && res.reason === "checkmate") this.audio.play(mover === "w" ? "win" : "lose");
      else if (san.indexOf("+") >= 0 || san.indexOf("#") >= 0) this.audio.play("check");
      else if (m.captured) this.audio.play("capture");
      else this.audio.play("move");
    }
    this.notify();
    if (res) { this.finishGame(res); return; }
    // Black's turn starts a computer reply.
    if (st.turn === "b") {
      this.setStatus(this.t("computerTurn"), "");
      this.computerMoveSoon();
    } else {
      this.setStatus(this.turnStatus(), "");
    }
    this.notify();
  }

  finishGame(res) {
    this.over = true;
    this.resultInfo = res;
    this.setStatus(this.resultMessage(res), "");
    this.notify();
  }

  // Stop a computer move that is still waiting to happen, and clear
  // the thinking flag with it. Called whenever the player restarts,
  // undoes or resets: the pending reply belongs to the position
  // being left behind, not to the one the player is about to see.
  cancelComputerMove() {
    for (const id of this.computerTimers) clearTimeout(id);
    this.computerTimers = [];
    this.thinking = false;
  }

  // The computer moves after a short pause, so its "thinking"
  // state is visible and the board doesn't jump instantly. The
  // search itself runs inside a second timeout so the browser
  // gets a chance to paint the thinking indicator first.
  computerMoveSoon() {
    this.thinking = true;
    this.notify();
    const outer = setTimeout(() => {
      const inner = setTimeout(() => {
        this.thinking = false;
        // A stale timer must never play a move: if the game was
        // restarted, undone or finished while this reply was
        // waiting, it is no longer the computer's turn (or the
        // game is over) and the reply is simply dropped. Without
        // this guard a timer left over from an old position would
        // play the side-to-move's best move as if the computer
        // had played it.
        if (this.over || this.engineState.turn !== "b") {
          this.notify();
          return;
        }
        const m = chooseComputerMove(this.engineState, this.level);
        if (m) this.playMove(m);
        else this.notify();
      }, CONFIG.COMPUTER_SEARCH_DELAY_MS);
      this.computerTimers.push(inner);
    }, CONFIG.COMPUTER_THINK_MS);
    this.computerTimers.push(outer);
  }

  // ---------- Square taps and drag-and-drop ----------
  // Try to move the currently selected piece to square `sq`.
  // Shared by click-to-move and by dropping a dragged piece.
  // Returns true when a move was played (or the promotion
  // chooser opened).
  tryMoveSelectedTo(sq) {
    let target = null;
    for (let i = 0; i < this.selectedMoves.length; i++) {
      if (this.selectedMoves[i].to === sq) { target = this.selectedMoves[i]; break; }
    }
    if (!target) return false;
    // Pawn reaching the last rank: ask which piece to become.
    // (All four promotion moves share the same from/to.)
    const promos = this.selectedMoves.filter((m) => m.to === sq && m.promo);
    if (promos.length) {
      this.pendingPromo = promos;
      this.notify();
      return true;
    }
    this.playMove(target);
    return true;
  }

  // A tap on a square: a highlighted target square makes the move,
  // otherwise select one of the player's own pieces (or clear the
  // selection when tapping an empty square or an enemy piece).
  selectSquare(sq) {
    if (this.isInputBlocked()) return false;
    // Tapping a highlighted target square makes the move.
    if (this.tryMoveSelectedTo(sq)) return true;
    const p = this.engineState.board[sq];
    // The selectable pieces are the side to move's: White's, since
    // only White is human (the guard above already stopped
    // Black's turn).
    const side = this.engineState.turn;
    if (p && p[0] === side) {
      this.selected = sq;
      this.selectedMoves = legalMoves(this.engineState, side).filter((m) => m.from === sq);
      this.hintMove = null;
    } else {
      this.selected = -1; this.selectedMoves = [];
    }
    this.notify();
    return true;
  }

  // The promotion chooser's answer: close the chooser and play the
  // chosen promotion move. (The view closes the overlay when the
  // pending list clears.)
  choosePromo(move) {
    this.pendingPromo = null;
    this.playMove(move);
  }

  // Drag bookkeeping: the drag controller asks the state owner to
  // mark the drag so the view can highlight the source square, the
  // hover square and the legal targets — the controller never
  // writes game fields itself.
  markDragStart(from, moves) {
    this.selected = from;
    this.selectedMoves = moves;
    this.hintMove = null;
    this.dragFrom = from;
    this.notify();
  }
  markDragHover(sq) {
    this.dragHover = sq;
    this.notify();
  }
  clearDragMarks() {
    this.dragFrom = -1; this.dragHover = -1;
    this.notify();
  }

  // ---------- Undo ----------
  // Undo takes back a full round (computer's reply + your move),
  // so it's your turn again with the position as it was.
  // Deliberately NOT gated on `over`: undoing after checkmate is
  // how a finished game reopens, so only a running computer move
  // blocks it.
  undoRound() {
    const st = this.engineState;
    if (!st.history.length) return;
    // Taking back the round also takes back the computer's reply —
    // including one still waiting to be played. (The Undo button is
    // disabled while the computer thinks, but the action itself must
    // be safe at any moment, so the pending reply is cancelled
    // rather than left to fire on the rewound position.)
    this.cancelComputerMove();
    // Normally 2 plies, so it is your turn again — 1 ply when it
    // is somehow the computer's turn, e.g. undo pressed right
    // after your move was played but before the reply arrived.
    const steps = Math.min(st.turn === "w" ? 2 : 1, st.history.length);
    for (let i = 0; i < steps; i++) {
      const undo = st.history[st.history.length - 1];
      const m = undo.move;
      // Decrement the repetition count for the position we're leaving.
      const key = positionKey(st);
      if (st.posCounts[key]) st.posCounts[key]--;
      if (m.captured) {
        this.unmakeAndFix(m);
      } else {
        unmakeMove(st);
      }
    }
    this.over = false;
    this.resultInfo = null;
    this.selected = -1; this.selectedMoves = []; this.hintMove = null;
    this.hintSan = null; this.hintFromTo = null;
    this.lastMove = null;
    this.setStatus(this.turnStatus(), this.t("undone"));
    this.notify();
  }
  // Helper for undoRound: remove the captured piece from the right
  // list. The mover is determined after unmakeMove flips the turn:
  // once the move is taken back it is the mover's turn again, so
  // the mover's capture list is the one holding the piece.
  unmakeAndFix(m) {
    const capturedLetter = m.captured;
    unmakeMove(this.engineState);
    const mover = this.engineState.turn;   // after unmake, it's the mover's turn again
    const list = mover === "w" ? this.capturedByWhite : this.capturedByBlack;
    const idx = list.lastIndexOf(capturedLetter);
    if (idx >= 0) list.splice(idx, 1);
  }

  // ---------- Hint ----------
  // Best move for the player (White): the hint is worked out after
  // a short delay, and only ever shown for the exact position the
  // player asked about.
  requestHint() {
    const st = this.engineState;
    // Black's turn belongs to the computer, so there is nothing
    // to hint then; the hint is White's only.
    if (this.over || this.thinking) return;
    if (st.turn !== "w") return;
    const side = st.turn;
    this.hintsUsed += 1;
    // Remember the exact position the player asked about, so a
    // hint is only ever shown for that position, on the asking
    // side's turn.
    const askedKey = positionKey(st);
    this.setStatus(this.turnStatus(), "");
    this.notify();
    setTimeout(() => {
      // The position changed while the hint was being worked
      // out (a move was played, or the game was undone or
      // restarted): drop the hint rather than show a move that
      // belongs to a different position or to the other side.
      if (this.over || st.turn !== side || positionKey(st) !== askedKey) return;
      const m = bestHintMove(st);
      if (!m) return;
      // Final guard: only ever highlight one of the asking
      // side's own pieces, and say so in words as well.
      const piece = st.board[m.from];
      if (!piece || piece[0] !== side) return;
      this.hintMove = { from: m.from, to: m.to };
      const san = toSAN(st, m);
      this.hintSan = san;
      this.hintFromTo = squareName(m.from) + " → " + squareName(m.to);
      this.setStatus(this.turnStatus(), this.hintSubText());
      this.notify();
    }, CONFIG.HINT_DELAY_MS);
  }

  // ---------- Controls ----------
  // Switch language from the globe menu: translate everything
  // in place and remember the choice for next time.
  setLanguage(code) {
    if (!I18N[code] || code === this.lang) return;
    this.lang = code;
    this.persistLang(code);
    this.refreshStatusText();
    this.notify();
  }

  toggleFlip() {
    this.flipped = !this.flipped;
    this.notify();
  }

  toggleSound() {
    this.sound = !this.sound;
    // No notify: the sound switch has no rendered state of its
    // own — main flips the button's aria-pressed directly.
  }

  // The level applies from the computer's next move (it only
  // changes how the computer thinks, never the board or rules).
  setLevel(key) {
    if (!CONFIG.LEVELS[key]) return;
    this.level = key;
    const name = I18N[this.lang][key];
    this.setStatus(
      !this.over ? this.turnStatus() : this.statusMain,
      this.t("levelNow")(name)
    );
    this.notify();
  }

  // ---------- Reset (like the crossword game's Reset) ----------
  // Tapping Reset only opens the confirmation; the clocks pause
  // while it is up (the tick checks resetConfirmOpen). Yes
  // restarts from the starting position at the same level — newGame()
  // keeps the level and clears the move list, captured pieces,
  // clocks and hints. No, or a tap on the dimmed backdrop, leaves
  // the game completely untouched.
  openResetConfirm() {
    // While the computer is thinking, Reset does nothing: the
    // reply it is about to play belongs to the game being reset,
    // and the dialog must not open on top of a move in flight.
    if (this.thinking || this.resetConfirmOpen) return;
    this.resetConfirmOpen = true;
    this.notify();
  }
  closeResetConfirm() {
    this.resetConfirmOpen = false;
    this.notify();
  }
  confirmReset() {
    this.closeResetConfirm();
    this.newGame();
  }
}
