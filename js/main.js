// js/main.js — init(): gather elements, build the game, wire events.
//
// Wiring rules followed here:
// - ONE delegated listener per container: the board handles click /
//   pointerdown / mousemove / focusin / focusout by delegation (the
//   64 squares never get individual listeners), the level pill row
//   delegates on .level-btn, and the promotion chooser delegates
//   on [data-promo]. Everything else is a single button.
// - The sound button toggles by aria-pressed (never by swapping
//   emoji text): the button carries aria-pressed="true"/"false",
//   and the stylesheet shows the matching speaker icon.
// - The view registers once via game.subscribe(); after every
//   state change the game notifies and the view renders — that is
//   the render → refreshUndoBtn wiring (the Undo button's enabled
//   state is refreshed after each render).

import { ChessGame } from "./state.js";
import { AudioPlayer } from "./audio.js";
import { DragController } from "./drag.js";
import {
  collectElements, buildBoard, render, renderClocks,
  showPieceTooltip, hidePieceTooltip,
  applyLang, refreshStatusText, applyLevel, refreshUndoBtn,
  openPromo, closePromo, handlePromoClick, displayToSquare,
  toggleFullscreen, updateFullscreenButton, onFullscreenKeydown
} from "./view.js";
import { pieceLabel } from "./i18n.js";

// Module scripts are deferred by default, so the DOM is already
// parsed when this runs — no DOMContentLoaded wrapper is needed.
init();

function init() {
  const els = collectElements();

  // The audio player asks the game whether sound is on, each time
  // it is asked to play — the switch lives on the game, so the two
  // can never drift apart. `game` is declared first so the callback
  // can close over it; it only runs after the game exists.
  let game;
  const audio = new AudioPlayer(() => game.sound);
  game = new ChessGame(audio);

  // Which board square is under client point (x, y)? Computed
  // from the board's bounding box so it also works while the
  // pointer is between squares or just off the edge. The board
  // is flat 2D only, so plain rectangle maths maps a point to
  // a square linearly — no elementFromPoint branch is needed.
  function squareFromClient(x, y) {
    const rect = els.board.getBoundingClientRect();
    const cell = rect.width / 8;
    const dc = Math.floor((x - rect.left) / cell);
    const dr = Math.floor((y - rect.top) / cell);
    if (dr < 0 || dr > 7 || dc < 0 || dc > 7) return -1;
    return displayToSquare(game.flipped, dr * 8 + dc);
  }

  const drag = new DragController({ game, view: { els }, squareFromClient });

  // Mouse over the board: name the piece under the pointer,
  // if there is one. Empty squares show nothing, and the
  // popup stays away while a piece is being dragged (the
  // floating drag copy is already telling that story).
  function onSquareHoverMove(ev) {
    if (drag.isActive()) { hidePieceTooltip(els); return; }
    const cell = ev.target && ev.target.closest ? ev.target.closest(".sq") : null;
    if (!cell || !els.board.contains(cell) || !game.engineState) { hidePieceTooltip(els); return; }
    const sq = parseInt(cell.dataset.square, 10);
    const p = isNaN(sq) ? null : game.engineState.board[sq];
    if (!p) { hidePieceTooltip(els); return; }
    showPieceTooltip(els, pieceLabel(game.lang, p), ev.clientX, ev.clientY);
  }
  // Keyboard focus on a square gets the same popup, centred
  // above that square, so the names aren't mouse-only.
  function onSquareFocusIn(ev) {
    const cell = ev.target && ev.target.closest ? ev.target.closest(".sq") : null;
    if (!cell || !game.engineState) return;
    const sq = parseInt(cell.dataset.square, 10);
    const p = isNaN(sq) ? null : game.engineState.board[sq];
    if (!p) { hidePieceTooltip(els); return; }
    const rect = cell.getBoundingClientRect();
    showPieceTooltip(els, pieceLabel(game.lang, p), rect.left + rect.width / 2, rect.top);
  }

  buildBoard(els, {
    // One delegated click on the board: the square comes from the
    // tapped button's data-square, never from a per-button handler.
    click(ev) {
      // A finished drag ends with a click event too — swallow it
      // so the drop isn't also read as a tap.
      if (drag.consumeSuppressedClick()) return;
      const cell = ev.target && ev.target.closest ? ev.target.closest(".sq") : null;
      if (!cell || !els.board.contains(cell)) return;
      const sq = parseInt(cell.dataset.square, 10);
      if (!isNaN(sq)) game.selectSquare(sq);
    },
    pointerdown(ev) {
      drag.onPointerDown(ev);
      hidePieceTooltip(els);
    },
    mousemove: onSquareHoverMove,
    mouseleave() { hidePieceTooltip(els); },
    focusin: onSquareFocusIn,
    focusout() { hidePieceTooltip(els); }
  });

  // Dragging is tracked at window level so the piece keeps
  // following the pointer even outside the board; the drop
  // square is then simply "no square" and the piece returns.
  // The move listener is non-passive because a drag calls
  // preventDefault() (to keep the page from scrolling mid-drag).
  window.addEventListener("pointermove", (ev) => drag.onPointerMove(ev), { passive: false });
  window.addEventListener("pointerup", (ev) => drag.onPointerUp(ev));
  window.addEventListener("pointercancel", (ev) => drag.onPointerCancel(ev));

  // Difficulty pill selector: one delegated listener for the row.
  els.levels.addEventListener("click", (ev) => {
    const b = ev.target && ev.target.closest ? ev.target.closest(".level-btn") : null;
    if (!b) return;
    game.setLevel(b.dataset.level);
    applyLevel(game, els);
  });

  // Who-plays-first switch: one delegated listener for the row.
  // The game locks the choice itself once the game has started,
  // so the buttons are disabled then and the click is a no-op.
  els.firstSwitch.addEventListener("click", (ev) => {
    const b = ev.target && ev.target.closest ? ev.target.closest(".first-btn") : null;
    if (!b) return;
    game.chooseFirst(b.dataset.first === "computer" ? "b" : "w");
  });

  // Promotion chooser: one delegated listener on [data-promo].
  els.promoChoices.addEventListener("click", (ev) => handlePromoClick(els, ev));

  els.resetBtn.addEventListener("click", () => game.openResetConfirm());
  els.resetYesBtn.addEventListener("click", () => game.confirmReset());
  els.resetNoBtn.addEventListener("click", () => game.closeResetConfirm());
  // A tap on the dimmed backdrop (not the dialog box) closes it.
  els.resetOverlay.addEventListener("click", (ev) => {
    if (ev.target === els.resetOverlay) game.closeResetConfirm();
  });
  // Win celebration: Play again starts a fresh game at once
  // (the game is over, so no confirmation); View board, or a
  // tap on the dimmed backdrop, dismisses the card and leaves
  // the result banner showing.
  els.winPlayAgainBtn.addEventListener("click", () => game.newGame());
  els.winViewBoardBtn.addEventListener("click", () => game.dismissWinCelebration());
  els.winOverlay.addEventListener("click", (ev) => {
    if (ev.target === els.winOverlay) game.dismissWinCelebration();
  });
  els.undoBtn.addEventListener("click", () => game.undoRound());
  els.hintBtn.addEventListener("click", () => game.requestHint());
  els.flipBtn.addEventListener("click", () => game.toggleFlip());

  // Sound: flip the switch, then flip which speaker icon shows.
  // The button carries aria-pressed; the stylesheet hides the
  // icon that doesn't apply. Never emoji textContent.
  function syncSoundIcon() {
    els.soundBtn.setAttribute("aria-pressed", String(game.sound));
  }
  els.soundBtn.addEventListener("click", () => {
    game.toggleSound();
    syncSoundIcon();
  });

  // Language menu: the globe button toggles it (and stops the
  // click reaching the document handler below, which would close
  // it again immediately).
  function closeLangMenu() {
    els.langMenu.classList.remove("show");
    els.langBtn.setAttribute("aria-expanded", "false");
  }
  function toggleLangMenu() {
    const open = els.langMenu.classList.toggle("show");
    els.langBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  els.langBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    toggleLangMenu();
  });
  // One delegated listener for the menu's language buttons.
  els.langMenu.addEventListener("click", (ev) => {
    const b = ev.target && ev.target.closest ? ev.target.closest("button[data-lang]") : null;
    if (!b) return;
    game.setLanguage(b.dataset.lang);
    applyLang(game, els);
    refreshStatusText(game, els);
    render(game, els);
    closeLangMenu();
  });
  // A click anywhere outside the language picker closes the menu…
  document.addEventListener("click", (ev) => {
    if (!ev.target.closest(".lang-wrap")) closeLangMenu();
  });
  // …and so does Escape (which also dismisses the win
  // celebration card, if it is up, and the expanded fullscreen
  // fallback, if that is up — the card first, exactly as the
  // artifact does: only when the card is not up does Escape
  // leave the fallback. Native fullscreen's Esc is left to
  // the browser; fullscreenchange re-syncs the button then).
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      closeLangMenu();
      if (game.celebrationShown) game.dismissWinCelebration();
      else onFullscreenKeydown(game, els, ev);
    }
  });

  // Fullscreen: the button toggles it (real Fullscreen API
  // first, expanded in-page fallback where the API is denied),
  // and the fullscreenchange event re-syncs the button when
  // the player leaves with Esc or the browser UI instead.
  els.fullscreenBtn.addEventListener("click", () => toggleFullscreen(game, els));
  document.addEventListener("fullscreenchange", () => updateFullscreenButton(game, els));

  // Keep the Undo button's enabled state in sync after each render,
  // and keep the promotion chooser in sync with the game's pending
  // list (it opens when a pawn reaches the last rank, closes when
  // the choice is made or the game restarts). Clock ticks only
  // refresh the clock readouts — a full render every second would
  // also dismiss the piece-name tooltip.
  game.subscribe((_g, kind) => {
    if (kind === "clock") { renderClocks(game, els); return; }
    render(game, els);
    refreshUndoBtn(game, els);
    if (game.pendingPromo) openPromo(game, els, game.pendingPromo, (m) => game.choosePromo(m));
    else closePromo(els);
  });

  // The language is read from storage by the game itself, so the
  // first paint already speaks the player's language.
  applyLang(game, els);
  applyLevel(game, els);
  syncSoundIcon();
  game.newGame();
}
