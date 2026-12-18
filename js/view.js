// js/view.js — rendering only.
//
// The view reads the game and writes the DOM; it never owns game
// state and never decides a move. Every update is surgical: a
// className, a textContent or a set of children only changes when
// the new value differs from what is already there, so a render
// never rebuilds the board (the 64 square buttons are created once
// by buildBoard) and never disturbs a square the player is
// interacting with.
//
// Dynamic content is always built with createElement/textContent —
// never by parsing an HTML string — so a piece glyph or a SAN
// string can never be mistaken for markup. The only
// style.setProperty uses are genuinely dynamic values: the
// tooltip's x/y coordinates, the drag ghost's size and position,
// and each confetti piece's --drift / --spin.

import { CONFIG } from "./config.js";
import { VALUES, squareName, inCheck, findKing } from "./engine.js";
import { I18N, PIECE_FILES, pieceLabel } from "./i18n.js";

// Build a piece image: the flat black-and-white PNG (a render of
// the original Cburnett vector piece — the Wikipedia/lichess set,
// chosen Dec 17, 2026) for `color` ("w"/"b") and
// `letter` ("K"/"Q"/"R"/"B"/"N"/"P").
// `cls` adds one more class (the board squares pass "piece").
// The src is built only from the engine's own constants and the
// fixed PIECE_FILES table — never from user input — so it can
// never point anywhere but at the game's own assets. The pc-*
// class sets the piece's height share (--ph), so board,
// captured trays, drag ghost and promotion chooser all share
// one set of proportions. The knight images are used as they
// are: in this set both knights face left.
export function pieceImg(color, letter, cls) {
  const img = document.createElement("img");
  img.className = "piece-img pc-" + letter.toLowerCase() + (cls ? " " + cls : "");
  img.src = "assets/" + (color === "w" ? "white" : "black") +
            "-" + PIECE_FILES[letter] + "-transparent.png";
  img.alt = "";
  img.setAttribute("aria-hidden", "true");
  img.draggable = false;
  return img;
}

// Map a display position (0..63, top-left first) to a board
// square, honouring the flip setting.
export function displayToSquare(flipped, d) {
  if (!flipped) return d;
  const r = d >> 3, c = d & 7;
  return (7 - r) * 8 + (7 - c);
}

// Collect every element the game touches, by id. The board frame
// and the level container have no ids, so they come from selectors.
export function collectElements() {
  const $ = (id) => document.getElementById(id);
  return {
    board: $("board"),
    status: $("status"), statusSub: $("statusSub"),
    banner: $("banner"), barBlack: $("barBlack"), barWhite: $("barWhite"),
    capturedTopPanel: $("capturedTopPanel"), capturedBottomPanel: $("capturedBottomPanel"),
    clockWhite: $("clockWhite"), clockBlack: $("clockBlack"),
    capturedByWhite: $("capturedByWhite"), capturedByBlack: $("capturedByBlack"),
    diffWhite: $("diffWhite"), diffBlack: $("diffBlack"),
    capturedTopLabel: $("capturedTopLabel"), capturedBottomLabel: $("capturedBottomLabel"),
    topWhoLabel: $("topWhoLabel"), bottomWhoLabel: $("bottomWhoLabel"),
    thinkingLabel: $("thinkingLabel"), langCode: $("langCode"),
    promoOverlay: $("promoOverlay"), promoChoices: $("promoChoices"),
    undoBtn: $("undoBtn"), langBtn: $("langBtn"),
    boardFrame: document.querySelector(".board-frame"),
    langMenu: $("langMenu"), resetOverlay: $("resetOverlay"),
    gameTimer: $("gameTimer"), hintsCount: $("hintsCount"),
    pieceTooltip: $("pieceTooltip"),
    soundBtn: $("soundBtn"), resetBtn: $("resetBtn"),
    fullscreenBtn: $("fullscreenBtn"),
    hintBtn: $("hintBtn"), flipBtn: $("flipBtn"),
    resetYesBtn: $("resetYesBtn"), resetNoBtn: $("resetNoBtn"),
    firstSwitch: $("firstSwitch"),
    firstBtns: document.querySelectorAll(".first-btn"),
    winOverlay: $("winOverlay"), winConfetti: $("winConfetti"),
    winKing: $("winKing"), winTitle: $("winTitle"),
    winSubtitle: $("winSubtitle"), winStats: $("winStats"),
    winPlayAgainBtn: $("winPlayAgainBtn"), winViewBoardBtn: $("winViewBoardBtn"),
    levels: document.querySelector(".levels")
  };
}

// Create the 64 `.sq` buttons ONCE, and attach ONE delegated
// listener per board event through `handlers` (main supplies them).
// Squares never get individual listeners, so nothing is re-wired
// on a move, a flip or a new game.
export function buildBoard(els, handlers) {
  const boardEl = els.board;
  for (let d = 0; d < 64; d++) {
    const btn = document.createElement("button");
    btn.className = "sq";
    btn.setAttribute("role", "gridcell");
    boardEl.appendChild(btn);
  }
  if (!handlers) return;
  if (handlers.click) boardEl.addEventListener("click", handlers.click);
  if (handlers.pointerdown) boardEl.addEventListener("pointerdown", handlers.pointerdown);
  if (handlers.mousemove) boardEl.addEventListener("mousemove", handlers.mousemove);
  if (handlers.mouseleave) boardEl.addEventListener("mouseleave", handlers.mouseleave);
  if (handlers.focusin) boardEl.addEventListener("focusin", handlers.focusin);
  if (handlers.focusout) boardEl.addEventListener("focusout", handlers.focusout);
}

// ---------- Flip layout ----------
// Flipping the board swaps which side sits on top — but the
// player bars, captured rows and clocks are all written by
// colour, never by screen position: applyPlayerLabels names
// each bar by its colour's side (the human's bar reads "You"),
// renderCaptured fills capturedByBlack and capturedByWhite,
// renderClocks fills clockBlack and clockWhite, and the
// thinking dot is toggled on the computer's bar. If the rows
// stayed where they are, a flip would leave "Computer" on top
// while the computer's (black) pieces are at the bottom — the
// bug Jeff reported Dec 9, 2026: the board flipped, the names
// did not.
//
// Instead of teaching every one of those writers about the
// flip, the rows themselves move: the five blocks around the
// board — top captured panel, Computer bar, board frame, You
// bar, bottom captured panel — are reordered inside their
// parent div when flipped, so each side's whole row-set (its
// bar with its name, clock and thinking dot, plus its captured
// row) travels together. After the move, the colour-written
// elements sit in the right place on screen, and no other
// writer has to change at all.
export function applyFlipLayout(game, els) {
  const parent = els.boardFrame && els.boardFrame.parentElement;
  if (!parent) return;
  // The normal (unflipped) order, top to bottom: the computer's
  // captured row, the Computer bar, the board, the You bar, your
  // captured row. Flipped, the whole stack reverses, so your row
  // and bar end up above the board and the computer's below it.
  const normal = [
    els.capturedTopPanel,
    els.barBlack,
    els.boardFrame,
    els.barWhite,
    els.capturedBottomPanel,
  ];
  // All five blocks exist in index.html; if one is missing (a
  // markup change nobody told the view about) leave the layout
  // alone rather than reorder a half-known stack.
  if (normal.some((el) => !el)) return;
  const order = game.flipped ? normal.slice().reverse() : normal;
  // The layout is ever only the normal order or the fully
  // reversed one, so the first child alone tells which it is:
  // if it already matches the order we want, every row is in
  // place and there is nothing to move. Ordinary renders (a
  // move, a language switch) must not touch the DOM here — a
  // reorder would rebuild nothing, but it would still disturb
  // focus and cost a layout for no reason.
  if (parent.firstElementChild === order[0]) return;
  // appendChild on a child that is already in the parent moves
  // it to the end, so appending in order rebuilds the stack
  // exactly as listed.
  for (const el of order) parent.appendChild(el);
}

// ---------- Tooltip ----------
// Piece-name popup helpers. One shared element is reused: showing
// sets its text and position, hiding just fades it out. The
// horizontal position is clamped so the popup never spills off the
// sides of a narrow phone screen, and near the top of the screen it
// flips to below the pointer instead of above it.
export function showPieceTooltip(els, text, x, y) {
  if (!els.pieceTooltip) return;
  const el = els.pieceTooltip;
  el.textContent = text;
  const half = CONFIG.TOOLTIP_HALF_WIDTH_PX;   // generous half-width clamp for the pill
  el.style.setProperty("left", Math.max(half, Math.min(window.innerWidth - half, x)) + "px");
  el.style.setProperty("top", y + "px");
  el.classList.toggle("below", y < CONFIG.TOOLTIP_FLIP_Y_PX);
  el.classList.add("show");
  el.setAttribute("aria-hidden", "false");
}
export function hidePieceTooltip(els) {
  if (!els.pieceTooltip) return;
  els.pieceTooltip.classList.remove("show");
  els.pieceTooltip.setAttribute("aria-hidden", "true");
}

// ---------- Status ----------
export function setStatus(els, main, sub) {
  if (els.status && els.status.textContent !== (main || "")) els.status.textContent = main || "";
  if (els.statusSub && els.statusSub.textContent !== (sub || "")) els.statusSub.textContent = sub || "";
}

// ---------- Board rendering ----------
// Rebuild one square's children only when its contents changed.
// The signature (piece + coordinates) is kept in a data attribute,
// so a render that changes nothing costs one string compare.
function syncSquareChildren(cell, piece, rankCoord, fileCoord) {
  const sig = (piece || "") + "|" + (rankCoord || "") + "|" + (fileCoord || "");
  if (cell.dataset.sig === sig) return;
  cell.textContent = "";
  if (piece) {
    cell.appendChild(pieceImg(piece[0], piece[1], "piece"));
  }
  // Coordinates on the edge squares only (a-file and rank 1 row
  // as displayed), like a real board.
  if (rankCoord) {
    const span = document.createElement("span");
    span.className = "coord rank";
    span.textContent = rankCoord;
    cell.appendChild(span);
  }
  if (fileCoord) {
    const span = document.createElement("span");
    span.className = "coord file";
    span.textContent = fileCoord;
    cell.appendChild(span);
  }
  cell.dataset.sig = sig;
}

export function render(game, els) {
  // Any re-draw can move or remove the piece the popup is
  // naming (a move, a capture, a language switch): drop the
  // popup rather than leave a stale name hanging. The next
  // mouse move over a piece brings it straight back.
  hidePieceTooltip(els);
  // The rows around the board follow the flip: when flipped,
  // the You bar and your captured row move above the board and
  // the Computer bar and its row move below it, so the names
  // always sit beside their own pieces. render() runs on every
  // notify — including toggleFlip — so the layout follows the
  // first paint as well as every later flip, and the guard in
  // applyFlipLayout keeps ordinary renders from touching it.
  applyFlipLayout(game, els);
  // The bar and captured-row labels follow the human's side, so
  // they must be re-said on every render, not only on a language
  // switch: choosing "Computer first" renames the bars (the black
  // bar becomes "You") without any language change.
  applyPlayerLabels(game, els);
  applyFirstSwitch(game, els);
  const st = game.engineState;
  const boardEl = els.board;
  const legalTargets = {};
  game.selectedMoves.forEach((m) => { legalTargets[m.to] = m; });
  // The side to move's king, when in check, gets the red square.
  const checkSq = inCheck(st.board, st.turn) ? findKing(st.board, st.turn) : -1;
  for (let d = 0; d < 64; d++) {
    const sq = displayToSquare(game.flipped, d);
    const cell = boardEl.children[d];
    const r = sq >> 3, c = sq & 7;
    let cls = "sq " + ((r + c) % 2 === 0 ? "light" : "dark");
    if (game.lastMove && (sq === game.lastMove.from || sq === game.lastMove.to)) cls += " last";
    if (sq === game.selected) cls += " selected";
    if (sq === checkSq) cls += " incheck";
    if (game.hintMove && (sq === game.hintMove.from || sq === game.hintMove.to)) cls += " hintmark";
    if (sq === game.dragFrom) cls += " drag-source";
    if (sq === game.dragHover && game.dragHover !== game.dragFrom) cls += " drop-hover";
    if (legalTargets[sq]) cls += legalTargets[sq].captured ? " legalcap" : " legal";
    const p = st.board[sq];
    if (cell.className !== cls) cell.className = cls;
    syncSquareChildren(
      cell,
      p || null,
      c === (game.flipped ? 7 : 0) ? String(8 - r) : null,
      r === (game.flipped ? 0 : 7) ? "abcdefgh"[c] : null
    );
    cell.dataset.square = sq;
    const label = squareName(sq) + (p ? " " + pieceLabel(game.lang, p) : "");
    if (cell.getAttribute("aria-label") !== label) cell.setAttribute("aria-label", label);
  }
  renderCaptured(game, els);
  renderClocks(game, els);
  // The board is flat 2D only: the 3D view toggle was removed
  // (Dec 4, 2026), so there is no tilt or view label to apply here.
  setStatus(els, game.statusMain, game.statusSub);
  // The thinking dot and the reset dialog follow the game state,
  // so they can never disagree with it. The dot sits on the
  // computer's bar, whichever colour the computer is playing this
  // game (Black when you play first, White when the computer
  // opens) — the other bar never thinks.
  const computerBar = game.humanColor === "w" ? els.barBlack : els.barWhite;
  const humanBar = game.humanColor === "w" ? els.barWhite : els.barBlack;
  if (computerBar) computerBar.classList.toggle("thinking", game.thinking);
  if (humanBar) humanBar.classList.toggle("thinking", false);
  if (els.resetOverlay) els.resetOverlay.classList.toggle("open", game.resetConfirmOpen);
  if (game.over && game.resultInfo) showBanner(els, resultMessage(game, game.resultInfo));
  else hideBanner(els);
  // The win celebration follows the same flag the state owner
  // sets in finishGame, so the card can never disagree with the
  // game: it is up exactly while celebrationShown is true.
  renderWinCelebration(game, els);
}

// The square of the side-to-move's king is found inline in render()
// (inCheck + findKing above) — no helper needed here.

function materialOf(list) {
  return list.reduce((sum, p) => sum + VALUES[p], 0);
}

// Captured pieces in the panel next to each side, strongest first,
// as piece images in each row's tray; the material lead (+n) beside
// the tray that is ahead. Rebuilt only when the captured lists change.
// A row with nothing captured yet shows its "None yet" placeholder
// inside the tray instead of an empty one, so the panel never looks
// broken at the start of a game. New game and Undo clear the lists
// (state.js), so the placeholders come back on their own — nothing
// here needs to know about a restart.
export function renderCaptured(game, els) {
  // The language is part of the signature: the "None yet"
  // placeholder is translated text, so a language switch must
  // rebuild the tray just as a capture does.
  const sig = game.lang + "|" + game.capturedByWhite.join(",") + "/" + game.capturedByBlack.join(",");
  if (els.capturedByWhite.dataset.sig !== sig) {
    // `color` is the colour OF the captured pieces: White's tray
    // holds black pieces, Black's tray holds white ones.
    rebuildCapturedTray(els.capturedByWhite, game.capturedByWhite, "b", game);
    rebuildCapturedTray(els.capturedByBlack, game.capturedByBlack, "w", game);
    els.capturedByWhite.dataset.sig = sig;
    els.capturedByBlack.dataset.sig = sig;
  }
  const diff = (materialOf(game.capturedByWhite) - materialOf(game.capturedByBlack)) / 100;
  const whiteText = diff > 0 ? "+" + diff : "";
  const blackText = diff < 0 ? "+" + (-diff) : "";
  if (els.diffWhite.textContent !== whiteText) els.diffWhite.textContent = whiteText;
  if (els.diffBlack.textContent !== blackText) els.diffBlack.textContent = blackText;
}
function rebuildCapturedTray(el, list, color, game) {
  el.textContent = "";
  if (!list.length) {
    const none = document.createElement("span");
    none.className = "cap-none";
    none.textContent = game.t("noCapturesYet");
    el.appendChild(none);
    return;
  }
  list.slice().sort((a, b) => VALUES[b] - VALUES[a]).forEach((p) => {
    el.appendChild(pieceImg(color, p));
  });
}

function fmtClock(sec) {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return m + ":" + (s < 10 ? "0" : "") + s;
}
export function renderClocks(game, els) {
  if (!els.clockWhite) return;   // clock interval can tick before init
  const whiteText = fmtClock(game.clocks.w);
  const blackText = fmtClock(game.clocks.b);
  if (els.clockWhite.textContent !== whiteText) els.clockWhite.textContent = whiteText;
  if (els.clockBlack.textContent !== blackText) els.clockBlack.textContent = blackText;
  els.clockWhite.classList.toggle("active", !game.over && game.engineState.turn === "w");
  els.clockBlack.classList.toggle("active", !game.over && game.engineState.turn === "b");
  if (els.gameTimer) {
    const total = game.clocks.w + game.clocks.b;
    const mm = Math.floor(total / 60), ss = Math.floor(total % 60);
    const totalText = (mm < 10 ? "0" : "") + mm + ":" + (ss < 10 ? "0" : "") + ss;
    if (els.gameTimer.textContent !== totalText) els.gameTimer.textContent = totalText;
  }
  if (els.hintsCount) {
    const hintsText = String(game.hintsUsed);
    if (els.hintsCount.textContent !== hintsText) els.hintsCount.textContent = hintsText;
  }
}

// The end-of-game message for a gameResult(), in the current
// language. Kept separate so a language switch can re-say it.
export function resultMessage(game, res) {
  return game.resultMessage(res);
}

// ---------- Language ----------
// The player bars and captured rows are named with ids, not
// data-i18n keys, so a language switch re-says them here — and
// so does every render, because choosing "Computer first"
// renames them too (the black bar becomes "You"). The labels
// follow the human's side, not the screen position: the bar
// holding the human's colour reads "You" and its captured row
// reads "Captured by you", whichever colour that is.
export function applyPlayerLabels(game, els) {
  if (!els.topWhoLabel) return; // called from applyLang during init
  els.topWhoLabel.textContent = game.humanColor === "b" ? game.t("you") : game.t("computer");
  els.bottomWhoLabel.textContent = game.humanColor === "w" ? game.t("you") : game.t("computer");
  els.capturedTopLabel.textContent = game.humanColor === "b" ? game.t("capturedByYou") : game.t("capturedByComputer");
  els.capturedBottomLabel.textContent = game.humanColor === "w" ? game.t("capturedByYou") : game.t("capturedByComputer");
}

// ---------- Who-plays-first switch ----------
// The switch shows the current choice and locks (both buttons
// disabled, switch dimmed) once the game has started. It unlocks
// again on Reset, or if Undo takes the game all the way back to
// the starting position.
export function applyFirstSwitch(game, els) {
  if (!els.firstBtns || !els.firstSwitch) return; // render can run before init wires it
  els.firstBtns.forEach((b) => {
    const chosen = (b.dataset.first === "you") === (game.humanColor === "w");
    b.setAttribute("aria-pressed", chosen ? "true" : "false");
    b.disabled = game.started;
  });
  els.firstSwitch.classList.toggle("disabled", game.started);
}

// ---------- Fullscreen (Dec 10, 2026) ----------
// The Cross Math game's fullscreen button, wired the same way:
// the button is always shown (an earlier version hid it when
// document.fullscreenEnabled was false — but that is exactly
// what a sandboxed app frame reports, so the icon vanished
// where the game is actually played). Tapping tries the real
// Fullscreen API first; the state is read back from
// document.fullscreenElement (on fullscreenchange), so leaving
// with Esc or the browser UI restores the expand glyph too.
// Where the API is missing or the request is denied — a frame
// without fullscreen permission — the tap falls back to an
// expanded in-page mode: the game fills the whole frame, and
// the same button (or Esc) collapses it back. The flag lives
// at module level (like the promo callbacks WeakMap below):
// it is view chrome, not game state, so the state owner never
// hears about it — and no game action (move, undo, reset,
// language) ever touches it.
let expandedFallback = false;

export function isFullscreen() { return !!document.fullscreenElement; }
export function fullscreenActive() { return isFullscreen() || expandedFallback; }
export function isExpandedFallback() { return expandedFallback; }

// One sync point for the button, the body classes and the
// bilingual label: native entry/exit (fullscreenchange), the
// fallback, and a language switch all come through here, so
// the glyph, the classes and the words can never disagree.
export function updateFullscreenButton(game, els) {
  if (!els.fullscreenBtn) return;
  const active = fullscreenActive();
  els.fullscreenBtn.setAttribute("aria-pressed", active ? "true" : "false");
  document.body.classList.toggle("is-fullscreen", active);
  document.body.classList.toggle("is-expanded", expandedFallback);
  const label = active ? game.t("fullscreenExitLabel") : game.t("fullscreenLabel");
  els.fullscreenBtn.setAttribute("aria-label", label);
  els.fullscreenBtn.setAttribute("title", label);
}

export function setExpandedFallback(on, game, els) {
  expandedFallback = on;
  updateFullscreenButton(game, els);
}

export function toggleFullscreen(game, els) {
  if (isFullscreen()) {
    if (!document.exitFullscreen) return;
    try {
      const exiting = document.exitFullscreen();
      if (exiting && exiting.catch) exiting.catch(() => { /* denied: stay as we are */ });
    } catch (e) { /* denied: stay as we are */ }
    return;
  }
  if (expandedFallback) { setExpandedFallback(false, game, els); return; }
  // The request goes on document.documentElement (so the
  // :fullscreen rule matches <html>), with no vendor prefixes
  // and no fullscreenEnabled check — the button is deliberately
  // always shown. A missing request function, a thrown error,
  // or a rejected promise all mean the same thing: the frame
  // won't grant fullscreen, so expand in-page instead.
  const request = document.documentElement && document.documentElement.requestFullscreen;
  if (!request) { setExpandedFallback(true, game, els); return; }
  try {
    const entering = request.call(document.documentElement);
    if (entering && entering.catch) {
      entering.catch(() => { setExpandedFallback(true, game, els); });
    }
  } catch (e) { setExpandedFallback(true, game, els); }
}

// Esc leaves the expanded fallback, mirroring native fullscreen
// (whose Esc is left to the browser — fullscreenchange then
// re-syncs the button). The caller (main) checks the win card
// first, exactly as the artifact does: only when the card is
// not up does Escape leave the fallback.
export function onFullscreenKeydown(game, els, ev) {
  if (expandedFallback && (ev.key === "Escape" || ev.key === "Esc")) {
    setExpandedFallback(false, game, els);
  }
}

export function applyLang(game, els) {
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    const val = I18N[game.lang][key];
    if (typeof val === "string") el.textContent = val;
  });
  // The menu's check mark follows the active language.
  document.querySelectorAll("#langMenu button").forEach((b) => {
    b.setAttribute("aria-checked", b.dataset.lang === game.lang ? "true" : "false");
  });
  document.documentElement.lang = game.lang === "en" ? "en" : "zh";
  // The globe button's code follows the language: EN / 中文.
  if (els.langCode) els.langCode.textContent = game.lang === "zh" ? "中文" : "EN";
  // The fullscreen button's label follows the language too
  // (Full screen / Exit full screen, 全屏 / 退出全屏).
  updateFullscreenButton(game, els);
  applyPlayerLabels(game, els);
}

// Re-say the status line in the new language after a switch:
// the game itself, the clocks and any hint on the board are
// not disturbed — only the words change.
export function refreshStatusText(game, els) {
  game.refreshStatusText();
  setStatus(els, game.statusMain, game.statusSub);
  if (game.over && game.resultInfo) showBanner(els, resultMessage(game, game.resultInfo));
}

export function applyLevel(game, els) {
  document.querySelectorAll(".level-btn").forEach((b) => {
    b.setAttribute("aria-pressed", b.dataset.level === game.level ? "true" : "false");
  });
}

export function refreshUndoBtn(game, els) {
  // Undo is possible once the human has a move to take back: as
  // White any move at all, as Black only after your first Black
  // move (the computer's opening move alone can't be undone).
  els.undoBtn.disabled = !game.engineState || !game.humanHasMoved() || game.thinking;
}

// ---------- Promotion chooser ----------
// The pending promotion (list + callback) is kept in a WeakMap
// keyed by the choices element, so the delegated click handler in
// main can find it without a module-level mutable variable.
const promoCallbacks = new WeakMap();

export function openPromo(game, els, promos, onChoose) {
  const sig = promos.map((m) => m.promo).join(",");
  // Rebuild only when a different promotion set arrives (e.g. a
  // second pawn promoting while the chooser is already open).
  if (els.promoOverlay.classList.contains("open") && els.promoChoices.dataset.sig === sig) return;
  const box = els.promoChoices;
  box.textContent = "";
  // The chooser shows the promoting side's own colour — the side
  // to move is the promoter, since the move hasn't been played yet.
  const color = game.engineState.turn;
  promos.forEach((m) => {
    const b = document.createElement("button");
    b.appendChild(pieceImg(color, m.promo));
    b.setAttribute("aria-label", game.t("promoteTo") + " " + pieceLabel(game.lang, color + m.promo));
    b.dataset.promo = m.promo;
    box.appendChild(b);
  });
  box.dataset.sig = sig;
  promoCallbacks.set(box, { promos, onChoose });
  els.promoOverlay.classList.add("open");
}
export function closePromo(els) {
  els.promoOverlay.classList.remove("open");
}
// The delegated #promoChoices click handler: find the tapped
// promotion piece, close the chooser and hand the move back.
// Returns true when a promotion button was tapped.
export function handlePromoClick(els, ev) {
  const btn = ev.target && ev.target.closest ? ev.target.closest("[data-promo]") : null;
  if (!btn || !els.promoChoices.contains(btn)) return false;
  const entry = promoCallbacks.get(els.promoChoices);
  if (!entry) return false;
  const move = entry.promos.find((m) => m.promo === btn.dataset.promo);
  if (!move) return false;
  closePromo(els);
  entry.onChoose(move);
  return true;
}

// ---------- Banner ----------
// The end-of-game banner: a <strong> with the message, shown by
// class. Rebuilt only when the message itself changes.
export function showBanner(els, msg) {
  if (els.banner.dataset.msg !== msg) {
    els.banner.textContent = "";
    const strong = document.createElement("strong");
    strong.textContent = msg;
    els.banner.appendChild(strong);
    els.banner.dataset.msg = msg;
  }
  els.banner.classList.add("show");
}
export function hideBanner(els) {
  els.banner.classList.remove("show");
}

// ---------- Win celebration (Dec 10, 2026) ----------
// Only a player checkmate gets the full treatment: the overlay
// card (the player's king, the result in large type, the level
// beaten, and the game's moves / time / hints) with confetti
// falling behind it. The card's words are re-said on every render
// while it is up — a language switch while it is up re-translates
// it in place, the way refreshStatusText re-says the banner —
// but the confetti shower and the focus jump happen only on the
// hidden -> shown transition, so an ordinary re-render never
// re-drops the confetti or yanks focus back to Play again. The
// card's colours are fixed in both light and dark mode, like the
// board. (The overlay's own `show` class is the transition
// memory: if it is already on, the shower has already fallen.)
export function renderWinCelebration(game, els) {
  if (!els.winOverlay) return;
  // Dismissed (or never shown): take the card down and clear
  // whatever confetti is left. textContent = "" removes the
  // generated spans — no innerHTML anywhere in the shipped code.
  if (!game.celebrationShown) {
    if (els.winOverlay.classList.contains("show")) {
      els.winOverlay.classList.remove("show");
      if (els.winConfetti) els.winConfetti.textContent = "";
    }
    return;
  }
  // Fill in the card's words (and the player's king, white or
  // black as played) in the current language.
  const kingSrc = "assets/" + (game.humanColor === "w" ? "white" : "black") + "-king-transparent.png";
  if (els.winKing && els.winKing.getAttribute("src") !== kingSrc) els.winKing.setAttribute("src", kingSrc);
  const title = game.t("youWin");
  if (els.winTitle && els.winTitle.textContent !== title) els.winTitle.textContent = title;
  const subtitle = game.t("winSubtitle")(I18N[game.lang][game.level]);
  if (els.winSubtitle && els.winSubtitle.textContent !== subtitle) els.winSubtitle.textContent = subtitle;
  const stats = game.t("winStats")(
    Math.ceil(game.engineState.history.length / 2),
    fmtClock(game.clocks.w + game.clocks.b),
    game.hintsUsed,
  );
  if (els.winStats && els.winStats.textContent !== stats) els.winStats.textContent = stats;
  if (els.winOverlay.classList.contains("show")) return; // already up: words only
  spawnConfetti(els);
  els.winOverlay.classList.add("show");
  // Land keyboard focus on Play again, so Enter starts the next
  // game and Escape (View board) is one key away. The short
  // delay lets the pop animation land first.
  setTimeout(() => {
    if (els.winPlayAgainBtn && els.winPlayAgainBtn.focus) els.winPlayAgainBtn.focus();
  }, 60);
}

// A fresh shower of confetti: ~90 pieces in the board's own
// colours (gold, green, cream, terracotta), each with its own
// fall time, sideways drift and spin. The pieces remove
// themselves by fading out at the bottom; hiding the overlay
// clears whatever is left. Skipped entirely for reduced-motion
// users (the CSS hides the layer too).
function spawnConfetti(els) {
  const box = els.winConfetti;
  if (!box) return;
  box.textContent = "";
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const colors = ["#d9ab3c", "#5d9264", "#fff3d6", "#e0654f", "#f0d9b5"];
  for (let i = 0; i < 90; i++) {
    const piece = document.createElement("span");
    const size = 6 + Math.random() * 5;
    piece.style.left = (Math.random() * 100) + "%";
    piece.style.width = size + "px";
    piece.style.height = (size * (Math.random() < 0.3 ? 1 : 1.6)) + "px";
    if (Math.random() < 0.3) piece.style.borderRadius = "50%";
    piece.style.background = colors[i % colors.length];
    piece.style.animationDelay = (Math.random() * 0.4) + "s";
    piece.style.animationDuration = (2.2 + Math.random() * 1.8) + "s";
    piece.style.setProperty("--drift", (Math.random() * 180 - 90) + "px");
    piece.style.setProperty("--spin", (Math.random() * 900 - 450) + "deg");
    box.appendChild(piece);
  }
}
