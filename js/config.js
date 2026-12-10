/* ================================================================
   CONFIG — the one frozen configuration object for the Chess game.
   ----------------------------------------------------------------
   Every magic number in the game lives here, named, so no other
   module ever hard-codes a timing, a size, a frequency or a search
   cap. The object (and the nested LEVELS / frequency arrays) are
   frozen: a module that wants a different value must change this
   file deliberately, never mutate it at runtime by accident.
   `const`/`let` only, never `var`.
   ================================================================ */

export const CONFIG = Object.freeze({
  // ---- Board ----------------------------------------------------
  // The board is always 8x8; SQUARES is the flat board-array length.
  // (Engine indexes squares as row * 8 + col, row 0 = rank 8.)
  BOARD_SIZE: 8,
  SQUARES: 64,

  // ---- Engine ---------------------------------------------------
  // MATE_SCORE: a checkmate is worth far more than any material, so
  // the search always prefers mating (or delaying being mated) over
  // winning a queen. It must dwarf any reachable evaluation.
  MATE_SCORE: 100000,
  // SEARCH_WINDOW: the wide-open alpha-beta window used at the root
  // (searchRoot). Root moves are scored one by one with a full window
  // because correctness of the ranking matters more than speed there.
  SEARCH_WINDOW: 1000000,
  // QSEARCH_MAX_PLY: how deep the quiescence search may chase captures
  // past the horizon. Capped so a long capture sequence cannot run
  // away; beyond it the static evaluation stands.
  QSEARCH_MAX_PLY: 6,
  // MISTAKE_POOL_MAX_CP: on Easy/Medium the computer sometimes picks
  // a weaker move on purpose. The pool is only moves within this many
  // centipawns of the best — a "human" mistake, never a blunder that
  // hangs a queen or walks into mate.
  MISTAKE_POOL_MAX_CP: 300,
  // HINT_DEPTH: how many half-moves the hint search looks ahead.
  // Deeper than Hard would feel slow for a button tap; 3 is the
  // original's balance between a useful hint and a quick answer.
  HINT_DEPTH: 3,
  // FIFTY_MOVE_PLIES: plies without a pawn move or capture before the
  // game is a draw (100 plies = 50 moves by each side).
  FIFTY_MOVE_PLIES: 100,

  // ---- Difficulty levels ----------------------------------------
  // The ONLY thing that changes between levels: how far ahead the
  // engine looks, and how often / how far down the ranked move list
  // it may deliberately pick a weaker move. The board, the rules and
  // the pieces are identical at every level.
  LEVELS: Object.freeze({
    easy: Object.freeze({ depth: 1, mistakeRate: 0.35, mistakePool: 6 }),
    medium: Object.freeze({ depth: 2, mistakeRate: 0.12, mistakePool: 3 }),
    hard: Object.freeze({ depth: 3, mistakeRate: 0, mistakePool: 0 }),
    expert: Object.freeze({ depth: 4, mistakeRate: 0, mistakePool: 0 }),
  }),

  // ---- UI timing (milliseconds) ---------------------------------
  // CLOCK_TICK_MS: the game clocks tick once a second.
  CLOCK_TICK_MS: 1000,
  // COMPUTER_THINK_MS: pause after the player's move before the
  // computer starts, so its reply doesn't feel instantaneous.
  COMPUTER_THINK_MS: 350,
  // COMPUTER_SEARCH_DELAY_MS: the search itself runs after a short
  // delay so the "thinking" status paints before the (blocking)
  // search freezes the UI thread.
  COMPUTER_SEARCH_DELAY_MS: 30,
  // HINT_DELAY_MS: same idea for the hint button — let the status
  // update paint before the hint search blocks the thread.
  HINT_DELAY_MS: 30,
  // WIN_SOUND_STEP_MS: the win/lose arpeggios step one note every
  // this many milliseconds.
  WIN_SOUND_STEP_MS: 140,

  // ---- Drag ------------------------------------------------------
  // DRAG_THRESHOLD_PX: how far the pointer must move before a
  // press-and-hold becomes a drag instead of a tap. Small enough
  // to feel responsive, large enough that a shaky tap doesn't
  // lift the piece by accident.
  DRAG_THRESHOLD_PX: 7,
  // DRAG_THRESHOLD_PX_SQ: the squared threshold (7 * 7 = 49).
  // The activation test compares squared distance (dx*dx + dy*dy)
  // so it never pays for a Math.sqrt on every pointer move.
  DRAG_THRESHOLD_PX_SQ: 49,

  // ---- Tooltip ---------------------------------------------------
  // TOOLTIP_HALF_WIDTH_PX: the piece-name popup is clamped this far
  // from the screen edges (generous half-width for the pill) so it
  // never spills off a narrow phone screen.
  TOOLTIP_HALF_WIDTH_PX: 52,
  // TOOLTIP_FLIP_Y_PX: near the top of the screen the popup flips
  // to below the pointer instead of above it.
  TOOLTIP_FLIP_Y_PX: 76,

  // ---- Sound (quick bell-like ring, built with WebAudio; no audio files) ----
  // The move sound is a quick ring, built from four sine partials
  // that all start together: the fundamental (C6, 1046.5 Hz),
  // which carries the pitch and rings the longest, and three
  // quieter, higher partials that fade faster, the way the bright
  // overtones of a struck bell die away first. Captures ring a
  // little stronger (CAPTURE_STRENGTH). Check adds a double beep
  // on top of the ring; a player win adds the two-second fanfare
  // (FANFARE_MELODY / FANFARE_CHORD) on top of a stronger ring,
  // and a loss keeps its short descending chime. (Dec 10, 2026:
  // the ring replaces the wooden thock Jeff chose Dec 9 — same
  // call sites, different sound.)
  // [frequency in Hz, peak gain, seconds until silent] per
  // partial; the fundamental rings longest, the top partial
  // shortest. Each inner array is frozen too, like LEVELS.
  RING_PARTIALS: Object.freeze([
    Object.freeze([1046.5, 0.18, 0.38]),   // fundamental: the ring itself
    Object.freeze([2093, 0.07, 0.22]),     // octave partial
    Object.freeze([2637, 0.04, 0.14]),     // bright upper partial
    Object.freeze([3520, 0.02, 0.09]),     // faintest top sparkle
  ]),
  // RING_ATTACK_S: a 5 ms attack keeps the ring from starting with
  // a click; RING_STOP_EXTRA_S: the oscillators stop a little after
  // their gain has faded, so nothing is cut off mid-decay.
  RING_ATTACK_S: 0.005, RING_STOP_EXTRA_S: 0.02,
  // A capture rings a little stronger than a plain move.
  CAPTURE_STRENGTH: 1.15,
  // Check: a higher double beep on top of the ring — the first
  // beep lands CHECK_FIRST_DELAY_MS after the ring, the second
  // (quieter) one at CHECK_SECOND_DELAY_MS.
  CHECK_FREQ: 660, CHECK_DUR: 0.14, CHECK_GAIN: 0.09,
  CHECK_SECOND_DUR: 0.1, CHECK_SECOND_GAIN: 0.07,
  CHECK_FIRST_DELAY_MS: 110, CHECK_SECOND_DELAY_MS: 240,
  // Win: a two-second fanfare (Dec 10, 2026) replaces the old
  // three-note ascending arpeggio: a rising C-major flourish
  // (C–E–G, then a long high C held over a full C-major chord
  // with a low C underneath) plus two sparkle notes over the
  // top. Every note is scheduled on the audio clock in one go
  // (see AudioPlayer.winFanfare), never chained with setTimeout,
  // so it can't drift. Lose keeps the short descending chime:
  // the first note lands WIN_SOUND_START_MS after the ring, then
  // one note every WIN_SOUND_STEP_MS.
  // Melody: [frequency in Hz, seconds after the fanfare starts,
  // length in seconds, peak gain] per note.
  FANFARE_MELODY: Object.freeze([
    Object.freeze([523.25, 0, 0.20, 0.15]),    // C5
    Object.freeze([659.25, 0.17, 0.20, 0.15]), // E5
    Object.freeze([783.99, 0.34, 0.24, 0.16]), // G5
    Object.freeze([1046.5, 0.56, 0.95, 0.18]), // C6, held
    Object.freeze([1318.5, 1.18, 0.38, 0.08]), // E6 sparkle
    Object.freeze([1568.0, 1.36, 0.55, 0.07]), // G6 sparkle
  ]),
  // The held chord under the high C, plus its bass note: same
  // [frequency, delay, length, gain] shape as the melody.
  FANFARE_CHORD: Object.freeze([
    Object.freeze([261.63, 0.56, 0.95, 0.09]), // C4 bass
    Object.freeze([523.25, 0.56, 0.95, 0.06]), // C5
    Object.freeze([659.25, 0.56, 0.95, 0.06]), // E5
    Object.freeze([783.99, 0.56, 0.95, 0.06]), // G5
  ]),
  // FANFARE_START_DELAY_S: the fanfare starts this long after the
  // move ring, so the ring speaks first. FANFARE_NOTE_ATTACK_S:
  // each fanfare note's attack, so it speaks cleanly without a
  // click. FANFARE_HARMONIC_GAIN: the quiet octave harmonic on
  // top of each note is this fraction of the note's gain.
  // FANFARE_STOP_EXTRA_S: oscillators stop a little after their
  // gain has faded, so nothing is cut off mid-decay.
  FANFARE_START_DELAY_S: 0.14, FANFARE_NOTE_ATTACK_S: 0.025,
  FANFARE_HARMONIC_GAIN: 0.32, FANFARE_STOP_EXTRA_S: 0.02,
  LOSE_FREQS: Object.freeze([392, 330, 262]),
  LOSE_DUR: 0.18, LOSE_GAIN: 0.09,
  WIN_SOUND_START_MS: 110, WIN_SOUND_STEP_MS: 140,
  // BEEP_FADE: every beep fades to (almost) silence instead of
  // stopping dead, so there is no click at the end of the note.
  BEEP_FADE: 0.0001,

  // ---- Storage ---------------------------------------------------
  // LANG_STORAGE_KEY: the one stored preference — the language
  // choice, kept across visits (as in the crossword and Sudoku
  // games). Only honoured when it names a language the game has.
  LANG_STORAGE_KEY: "chess-lang",
});
