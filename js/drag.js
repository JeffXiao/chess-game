// js/drag.js — DragController, the drag-and-drop state machine.
//
// Dragging, like the crossword game: press and hold one of your
// pieces and it follows the pointer; the square under the pointer
// highlights; releasing on a legal square moves the piece there,
// releasing anywhere else sends it back. A press that never moves
// past the threshold is left alone so the plain click (select,
// then tap a target) still fires.
//
// States: idle → pending → dragging → dropped | cancelled.
// - idle:     no pointer held on a piece.
// - pending:  pointer down on one of your pieces, not yet moved
//             far enough to count as a drag (still a click).
// - dragging: past the threshold — the ghost follows the pointer.
// - dropped / cancelled: the pointer was released (on a square /
//             anywhere else); the next pointerdown starts over.
//
// The click that always follows a finished drag is swallowed by
// consumeSuppressedClick(), which the board click handler calls and
// which clears the flag synchronously in that same call — NEVER a
// flag cleared by setTimeout (the original's 100 ms timer could
// race a fast second tap; consuming it in the click handler cannot).

import { CONFIG } from "./config.js";
import { pieceImg } from "./view.js";
import { legalMoves } from "./engine.js";

export class DragController {
  // `game` is the ChessGame (the state owner — the controller asks
  // it to mark/select/move, never writes its fields directly).
  // `view` is a small handle on the view, `{ els }`, used for the
  // board element (the "dragging" class and the ghost's cell size).
  // `squareFromClient` maps a client point to a board square; it
  // is injected because it needs the board element and the game's
  // flip state, which live outside this controller.
  constructor({ game, view, squareFromClient }) {
    this.game = game;
    this.view = view;
    this.squareFromClient = squareFromClient;
    this.state = "idle";
    this.drag = null;   // {from, moves, startX, startY, pointerId, active, ghost, hover}
    this.suppressClick = false;
  }

  isActive() { return this.state === "pending" || this.state === "dragging"; }

  // Returns true exactly once after a drag ends; the board click
  // handler calls it and clears it synchronously in the same call.
  consumeSuppressedClick() {
    if (!this.suppressClick) return false;
    this.suppressClick = false;
    return true;
  }

  onPointerDown(ev) {
    if (ev.button !== undefined && ev.button !== 0) return;   // left button / touch only
    if (this.game.isInputBlocked()) return;
    const sq = this.squareFromClient(ev.clientX, ev.clientY);
    if (sq < 0) return;
    const p = this.game.engineState.board[sq];
    // Only the side to move's pieces can be picked up: yours,
    // since the guard above already stopped the computer's turn.
    const side = this.game.engineState.turn;
    if (!p || p[0] !== side) return;
    this.drag = {
      from: sq,
      moves: legalMoves(this.game.engineState, side).filter((m) => m.from === sq),
      startX: ev.clientX, startY: ev.clientY,
      pointerId: ev.pointerId, active: false, ghost: null, hover: -1
    };
    this.state = "pending";
  }

  onPointerMove(ev) {
    if (!this.drag || ev.pointerId !== this.drag.pointerId) return;
    if (!this.drag.active) {
      const dx = ev.clientX - this.drag.startX, dy = ev.clientY - this.drag.startY;
      // Squared compare, so no square root per pointermove: 49 is
      // 7px squared (CONFIG.DRAG_THRESHOLD_PX_SQ). Under ~7px the
      // press is still a click, not a drag.
      if (dx * dx + dy * dy < CONFIG.DRAG_THRESHOLD_PX_SQ) return;
      // Pick the piece up: select it (shows its legal targets)
      // and create the floating copy that follows the pointer.
      this.drag.active = true;
      this.state = "dragging";
      this.game.markDragStart(this.drag.from, this.drag.moves);
      const piece = this.game.engineState.board[this.drag.from];
      const cell = this.view.els.board.getBoundingClientRect().width / 8;
      const ghost = document.createElement("div");
      ghost.className = "drag-piece";
      // The floating copy is the same piece image as on the board
      // (kings' 8px trim included, via the pc-* class), so a
      // picked-up king doesn't grow back to full height.
      ghost.appendChild(pieceImg(piece[0], piece[1]));
      // Ghost size is genuinely dynamic (it tracks the live cell size),
      // so like its x/y it goes through setProperty, never a bare style
      // assignment — the skill's one exception for dynamic values.
      ghost.style.setProperty("width", cell + "px");
      ghost.style.setProperty("height", cell + "px");
      document.body.appendChild(ghost);
      this.drag.ghost = ghost;
      this.view.els.board.classList.add("dragging");
    }
    ev.preventDefault();
    // The ghost's x/y are genuinely dynamic coordinates, so they
    // go through setProperty, never a bare style assignment —
    // the skill's one exception for dynamic values (the others
    // are the tooltip's x/y and each confetti piece's drift/spin
    // in view.js).
    this.drag.ghost.style.setProperty("left", ev.clientX + "px");
    this.drag.ghost.style.setProperty("top", ev.clientY + "px");
    const hover = this.squareFromClient(ev.clientX, ev.clientY);
    if (hover !== this.drag.hover) {
      this.drag.hover = hover;
      this.game.markDragHover(hover);
      // The render above rebuilds square contents only; the ghost
      // lives on <body>, but re-pin it in case the board scrolled.
      this.drag.ghost.style.setProperty("left", ev.clientX + "px");
      this.drag.ghost.style.setProperty("top", ev.clientY + "px");
    }
  }

  // End a drag. If `drop` is true, try to move onto the square
  // under the pointer; either way the ghost goes away and the
  // piece is shown back on its home square unless it moved.
  endDrag(drop, ev) {
    if (!this.drag) return;
    const wasActive = this.drag.active;
    const dropSq = (drop && ev) ? this.squareFromClient(ev.clientX, ev.clientY) : -1;
    if (this.drag.ghost) this.drag.ghost.remove();
    this.view.els.board.classList.remove("dragging");
    this.game.clearDragMarks();
    this.drag = null;
    if (!wasActive) {
      // Plain click: let the board click handler deal with it.
      this.state = "idle";
      return;
    }
    // A finished drag ends with a click event too — the click
    // handler swallows it via consumeSuppressedClick(), so the
    // drop isn't also read as a tap.
    this.suppressClick = true;
    this.state = drop ? "dropped" : "cancelled";
    if (dropSq >= 0 && this.game.tryMoveSelectedTo(dropSq)) return;
    // Illegal square (or no square): the piece returns home.
    // Keep it selected with its legal targets showing, so a
    // follow-up tap on a highlighted square still moves it.
    this.game.notify();
  }

  onPointerUp(ev) { this.endDrag(true, ev); }
  onPointerCancel(ev) {
    if (this.drag && ev.pointerId === this.drag.pointerId) this.endDrag(false, ev);
  }
}
