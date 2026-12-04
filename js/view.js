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
// style.setProperty uses are the tooltip's genuinely dynamic x/y
// coordinates.

import { CONFIG } from "./config.js";
import { VALUES, squareName, inCheck, findKing } from "./engine.js";
import { I18N, GLYPHS, pieceLabel, translate } from "./i18n.js";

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
    board: $("board"), moves: $("moves"),
    status: $("status"), statusSub: $("statusSub"),
    banner: $("banner"), barBlack: $("barBlack"),
    clockWhite: $("clockWhite"), clockBlack: $("clockBlack"),
    capturedByWhite: $("capturedByWhite"), capturedByBlack: $("capturedByBlack"),
    diffWhite: $("diffWhite"), diffBlack: $("diffBlack"),
    promoOverlay: $("promoOverlay"), promoChoices: $("promoChoices"),
    undoBtn: $("undoBtn"), langBtn: $("langBtn"),
    viewBtn: $("viewBtn"), boardFrame: document.querySelector(".board-frame"),
    langMenu: $("langMenu"), resetOverlay: $("resetOverlay"),
    gameTimer: $("gameTimer"), hintsCount: $("hintsCount"),
    pieceTooltip: $("pieceTooltip"),
    soundBtn: $("soundBtn"), newBtn: $("newBtn"), resetBtn: $("resetBtn"),
    hintBtn: $("hintBtn"), flipBtn: $("flipBtn"),
    resetYesBtn: $("resetYesBtn"), resetNoBtn: $("resetNoBtn"),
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
function syncSquareChildren(cell, piece, pieceClass, rankCoord, fileCoord) {
  const sig = (piece || "") + "|" + (rankCoord || "") + "|" + (fileCoord || "");
  if (cell.dataset.sig === sig) return;
  cell.textContent = "";
  if (piece) {
    const span = document.createElement("span");
    span.className = "piece " + pieceClass;
    span.textContent = GLYPHS[piece];
    cell.appendChild(span);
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
      p ? p[1] : null,
      p ? (p[0] === "w" ? "piece-w" : "piece-b") : null,
      c === (game.flipped ? 7 : 0) ? String(8 - r) : null,
      r === (game.flipped ? 0 : 7) ? "abcdefgh"[c] : null
    );
    cell.dataset.square = sq;
    const label = squareName(sq) + (p ? " " + pieceLabel(game.lang, p) : "");
    if (cell.getAttribute("aria-label") !== label) cell.setAttribute("aria-label", label);
  }
  renderCaptured(game, els);
  renderMoves(game, els);
  renderClocks(game, els);
  // The 2D/3D view is part of the render, not a side effect of the
  // language switch: the original's toggleView called applyView
  // directly, but here every state change flows through this one
  // render entry point, so the board tilt and the 3D/2D label must
  // be applied here — otherwise tapping the view button flips the
  // state and nothing on screen changes (a bug the served-build
  // harness caught on the first run).
  applyView(game, els);
  setStatus(els, game.statusMain, game.statusSub);
  // The thinking dot and the reset dialog follow the game state,
  // so they can never disagree with it.
  if (els.barBlack) els.barBlack.classList.toggle("thinking", game.thinking);
  if (els.resetOverlay) els.resetOverlay.classList.toggle("open", game.resetConfirmOpen);
  if (game.over && game.resultInfo) showBanner(els, resultMessage(game, game.resultInfo));
  else hideBanner(els);
}

// The square of the side-to-move's king is found inline in render()
// (inCheck + findKing above) — no helper needed here.

function materialOf(list) {
  return list.reduce((sum, p) => sum + VALUES[p], 0);
}

// Captured pieces, strongest first, as glyphs in the trays; the
// material lead (+n) beside each tray. Rebuilt only when the
// captured lists change.
export function renderCaptured(game, els) {
  const sig = game.capturedByWhite.join(",") + "/" + game.capturedByBlack.join(",");
  if (els.capturedByWhite.dataset.sig !== sig) {
    rebuildCapturedTray(els.capturedByWhite, game.capturedByWhite, "cap-b");
    rebuildCapturedTray(els.capturedByBlack, game.capturedByBlack, "cap-w");
    els.capturedByWhite.dataset.sig = sig;
    els.capturedByBlack.dataset.sig = sig;
  }
  const diff = (materialOf(game.capturedByWhite) - materialOf(game.capturedByBlack)) / 100;
  const whiteText = diff > 0 ? "+" + diff : "";
  const blackText = diff < 0 ? "+" + (-diff) : "";
  if (els.diffWhite.textContent !== whiteText) els.diffWhite.textContent = whiteText;
  if (els.diffBlack.textContent !== blackText) els.diffBlack.textContent = blackText;
}
function rebuildCapturedTray(el, list, colorClass) {
  el.textContent = "";
  list.slice().sort((a, b) => VALUES[b] - VALUES[a]).forEach((p) => {
    const span = document.createElement("span");
    span.className = colorClass;
    span.textContent = GLYPHS[p];
    el.appendChild(span);
  });
}

// The move list as a two-column table (White | Black), the latest
// row highlighted; rebuilt only when the SAN list changes, and
// scrolled to the bottom so the newest move is visible.
export function renderMoves(game, els) {
  const list = game.engineState.sanList;
  const sig = list.join("\u0001")  // \u0001 cannot appear in a SAN string;
  if (els.moves.dataset.sig === sig) return;
  els.moves.textContent = "";
  if (!list.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = translate(game.lang, "noMovesYet");
    els.moves.appendChild(empty);
  } else {
    const table = document.createElement("table");
    for (let i = 0; i < list.length; i += 2) {
      const isLast = i + 2 >= list.length;
      const tr = document.createElement("tr");
      if (isLast) tr.className = "current";
      const num = document.createElement("td");
      num.className = "num";
      num.textContent = (i / 2 + 1) + ".";
      const white = document.createElement("td");
      white.textContent = list[i];
      const black = document.createElement("td");
      black.textContent = list[i + 1] || "";
      tr.appendChild(num); tr.appendChild(white); tr.appendChild(black);
      table.appendChild(tr);
    }
    els.moves.appendChild(table);
  }
  els.moves.dataset.sig = sig;
  els.moves.scrollTop = els.moves.scrollHeight;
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
  applyView(game, els);   // the view button's label follows the language too
}

// Re-say the status line in the new language after a switch:
// the game itself, the clocks and any hint on the board are
// not disturbed — only the words change.
export function refreshStatusText(game, els) {
  game.refreshStatusText();
  setStatus(els, game.statusMain, game.statusSub);
  if (game.over && game.resultInfo) showBanner(els, resultMessage(game, game.resultInfo));
}

// ---------- 2D / 3D view ----------
// One toggle button: it reads "3D" on the flat board (tap
// to go 3D) and "2D" in 3D (tap to go back flat).
export function applyView(game, els) {
  if (els.board) els.board.classList.toggle("view-3d", game.view3d);
  if (els.boardFrame) els.boardFrame.classList.toggle("view-3d", game.view3d);
  if (els.viewBtn) {
    els.viewBtn.setAttribute("aria-pressed", game.view3d ? "true" : "false");
    const label = game.view3d ? "2D" : "3D";
    if (els.viewBtn.textContent !== label) els.viewBtn.textContent = label;
    const aria = translate(game.lang, game.view3d ? "view2d" : "view3d");
    els.viewBtn.setAttribute("aria-label", aria);
    els.viewBtn.title = aria;
  }
}

export function applyLevel(game, els) {
  document.querySelectorAll(".level-btn").forEach((b) => {
    b.setAttribute("aria-pressed", b.dataset.level === game.level ? "true" : "false");
  });
}

export function refreshUndoBtn(game, els) {
  els.undoBtn.disabled = !game.engineState || !game.engineState.history.length || game.thinking;
}

// ---------- Promotion chooser ----------
// The pending promotion (list + callback) is kept in a WeakMap
// keyed by the choices element, so the delegated click handler in
// main can find it without a module-level mutable variable.
const promoCallbacks = new WeakMap();

export function openPromo(els, promos, onChoose) {
  const sig = promos.map((m) => m.promo).join(",");
  // Rebuild only when a different promotion set arrives (e.g. a
  // second pawn promoting while the chooser is already open).
  if (els.promoOverlay.classList.contains("open") && els.promoChoices.dataset.sig === sig) return;
  const box = els.promoChoices;
  box.textContent = "";
  promos.forEach((m) => {
    const b = document.createElement("button");
    b.textContent = GLYPHS[m.promo];
    b.setAttribute("aria-label", "Promote to " + m.promo);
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
