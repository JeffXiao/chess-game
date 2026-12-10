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
    // Who plays first: the human's colour this game ("w" when you
    // play first, "b" when the computer opens). Everything that
    // follows the player — input, Hint, Undo, the bar labels, the
    // thinking dot — keys off this, not off White.
    this.humanColor = "w";
    // True once the first move has been played (or the computer has
    // been asked to open): the who-plays-first switch locks. Reset
    // — or Undo all the way back to the starting position — opens
    // it again.
    this.started = false;
    this.hintColor = null;   // colour the shown hint belongs to
    this.resultInfo = null;      // gameResult() of a finished game, for the same reason
    // Win celebration (Dec 10, 2026): true only while the
    // celebration card is up — a player checkmate. The view
    // renders the overlay from this flag, so newGame, undoRound
    // and dismissWinCelebration all clear it the same way.
    this.celebrationShown = false;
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
  // Only the human's side may move, so the computer's turn is
  // blocked whichever colour it is playing.
  isInputBlocked() {
    if (this.over || this.thinking || !!this.pendingPromo || this.resetConfirmOpen) return true;
    return !this.humanToMove();
  }

  // Is it the human's turn? The human plays White when they play
  // first and Black when the computer opens — so "your turn" is
  // the turn of humanColor, not always White.
  humanToMove() { return this.engineState.turn === this.humanColor; }

  // Has the human played at least one move yet? As White that is
  // any move at all; as Black the computer's opening move doesn't
  // count, so the first Black move is the second ply. (Undo's
  // guard: the computer's opening move can't be taken back on its
  // own, and the switch stays locked until a full round is undone
  // back to the start.)
  humanHasMoved() {
    return this.humanColor === "w"
      ? this.engineState.history.length >= 1
      : this.engineState.history.length >= 2;
  }

  setStatus(main, sub) {
    this.statusMain = main || "";
    this.statusSub = sub || "";
  }

  // The end-of-game message for a gameResult(), in the current
  // language. Kept separate so a language switch can re-say it.
  // Checkmate names the winner: you, or the computer — whichever
  // colour the human is playing this game. Draws are the same
  // either way.
  resultMessage(res) {
    if (res.result === "1-0" || res.result === "0-1") {
      const winner = res.result === "1-0" ? "w" : "b";
      return winner === this.humanColor ? this.t("youWin") : this.t("computerWins");
    }
    return this.t(res.reason === "stalemate" ? "drawStalemate" :
                 res.reason === "fifty" ? "drawFifty" :
                 res.reason === "material" ? "drawMaterial" : "drawRepetition");
  }

  // The status line for the side to move, in the current language:
  // the human's turn is "your turn" (with a check variant) and the
  // computer's turn is "Computer is thinking…", whichever colour
  // each side is playing. Every place that says whose turn it is
  // goes through here, so the wording can never disagree.
  turnStatus() {
    const st = this.engineState;
    if (!this.humanToMove()) return this.t("computerTurn");
    return inCheck(st.board, st.turn) ? this.t("yourTurnCheck") : this.t("yourTurn");
  }

  // The hint's second status line, re-said in the current
  // language: the hint is always the human's move.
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
    this.hintSan = null; this.hintFromTo = null; this.hintColor = null; this.resultInfo = null;
    this.over = false; this.thinking = false; this.pendingPromo = null;
    this.clocks = { w: 0, b: 0 }; this.clockStarted = false; this.hintsUsed = 0;
    this.capturedByWhite = []; this.capturedByBlack = [];
    this.dragFrom = -1; this.dragHover = -1;
    this.resetConfirmOpen = false;
    // A fresh game has no celebration up (see finishGame).
    this.celebrationShown = false;
    // A fresh game starts in the choosing state: you are White,
    // the board is unflipped, and the who-plays-first switch is
    // open again (see chooseFirst).
    this.humanColor = "w"; this.started = false; this.flipped = false;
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
    this.hintSan = null; this.hintFromTo = null; this.hintColor = null;
    this.clockStarted = true;
    // The first move played locks the who-plays-first switch.
    this.started = true;
    if (m.captured) {
      if (mover === "w") this.capturedByWhite.push(m.captured);
      else this.capturedByBlack.push(m.captured);
    }
    // Sound: check and checkmate outrank capture, capture outranks move.
    const res = gameResult(st);
    if (this.audio) {
      if (res && res.reason === "checkmate") this.audio.play(mover === this.humanColor ? "win" : "lose");
      else if (san.indexOf("+") >= 0 || san.indexOf("#") >= 0) this.audio.play("check");
      else if (m.captured) this.audio.play("capture");
      else this.audio.play("move");
    }
    this.notify();
    if (res) { this.finishGame(res); return; }
    // The computer's turn starts a computer reply; your turn says
    // so — and right after the computer's opening move as White
    // the note says you are Black, so the flipped board makes sense.
    if (!this.humanToMove()) {
      this.setStatus(this.t("computerTurn"), "");
      this.computerMoveSoon();
    } else {
      const openingNote = st.history.length === 1 && mover !== this.humanColor;
      this.setStatus(this.turnStatus(), openingNote ? this.t("gameStartedBlack") : "");
    }
    this.notify();
  }

  // ---------- Win celebration (Dec 10, 2026) ----------
  // Only a player checkmate gets the full treatment: the overlay
  // card (the player's king, the result in large type, the level
  // beaten, and the game's moves / time / hints) with confetti
  // falling behind it, while the fanfare plays (audio.play("win")
  // in playMove). A computer win or a draw keeps the small banner
  // only — noticeable in the status line, but no celebration for
  // the wrong side. The card stays until Play again (newGame) or
  // View board / backdrop / Escape (dismissWinCelebration).
  playerWon(res) {
    if (!res || res.reason !== "checkmate") return false;
    const winner = res.result === "1-0" ? "w" : "b";
    return winner === this.humanColor;
  }

  // View board (or a tap on the dimmed backdrop, or Escape)
  // dismisses the card and leaves the small result banner
  // showing, so Undo and Reset are reachable again. The game
  // itself stays over — only the celebration goes away.
  dismissWinCelebration() {
    if (!this.celebrationShown) return;
    this.celebrationShown = false;
    this.notify();
  }

  finishGame(res) {
    this.over = true;
    this.resultInfo = res;
    // The celebration goes up with the result — the view renders
    // the overlay from this flag on the same notify.
    this.celebrationShown = this.playerWon(res);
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
        if (this.over || this.humanToMove()) {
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
    // The selectable pieces are the side to move's: yours, since
    // the guard above already stopped the computer's turn.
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
    // Nothing of yours to take back yet: at the start, or as Black
    // after only the computer's opening move — that move can't be
    // taken back on its own (see humanHasMoved).
    if (!this.humanHasMoved()) return;
    // Taking back the round also takes back the computer's reply —
    // including one still waiting to be played. (The Undo button is
    // disabled while the computer thinks, but the action itself must
    // be safe at any moment, so the pending reply is cancelled
    // rather than left to fire on the rewound position.)
    this.cancelComputerMove();
    // Normally 2 plies, so it is your turn again — 1 ply when it
    // is somehow the computer's turn, e.g. undo pressed right
    // after your move was played but before the reply arrived.
    const steps = Math.min(this.humanToMove() ? 2 : 1, st.history.length);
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
    // Undo reopens the game, so a celebration card from the
    // checkmate being taken back goes away with it.
    this.celebrationShown = false;
    this.selected = -1; this.selectedMoves = []; this.hintMove = null;
    this.hintSan = null; this.hintFromTo = null; this.hintColor = null;
    this.lastMove = null;
    // Undo all the way back to the starting position reopens the
    // who-plays-first choice: the game hasn't started again.
    if (!st.history.length) this.started = false;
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
  // Best move for the player: the hint is worked out after
  // a short delay, and only ever shown for the exact position the
  // player asked about — whichever colour the player is.
  requestHint() {
    const st = this.engineState;
    // The computer's turn belongs to the computer, so there is
    // nothing to hint then; the hint is the human's only.
    if (this.over || this.thinking) return;
    if (!this.humanToMove()) return;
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
      this.hintColor = side;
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

  // ---------- Who plays first ----------
  // Choose who opens the game, before it starts: "w" (you play
  // first, as White, your pieces at the bottom) or "b" (the
  // computer opens as White and you play Black). Choosing
  // "Computer first" flips the board so your (Black) pieces are
  // at the bottom, locks the switch, and starts the computer's
  // opening move right away. Once the game has started the choice
  // is locked — Reset (or Undo back to the start) opens it again.
  chooseFirst(color) {
    if (this.started || this.thinking) return;
    this.humanColor = color;
    this.flipped = color === "b";
    this.selected = -1; this.selectedMoves = []; this.hintMove = null;
    this.hintSan = null; this.hintFromTo = null; this.hintColor = null;
    if (color === "b") {
      // The computer is about to open: the game has started, so
      // the switch locks now (before the move lands).
      this.started = true;
      this.setStatus(this.t("computerTurn"), this.t("gameStartedBlack"));
      this.notify();
      this.computerMoveSoon();
    } else {
      this.setStatus(this.turnStatus(), this.t("gameStarted"));
      this.notify();
    }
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
