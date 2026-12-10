// js/audio.js — the quick bell-like ring after a move, built
// with WebAudio; no audio files.
//
// The move sound is a quick bell-like ring, built from four sine
// partials that all start together:
//   1. the fundamental (C6, 1046.5 Hz), which carries the pitch
//      and rings the longest;
//   2. three quieter, higher partials that fade faster, the way
//      the bright overtones of a struck bell die away first and
//      leave the pure tone behind.
// The whole ring is over in well under half a second, so it marks
// the move without lingering into the next one. `strength` scales
// the whole thing (captures use a little more than 1).
// Check / checkmate add short sine chimes on top of the ring;
// a plain pitched tone (beep) is used only for those chimes.
// All frequencies, durations and gains come from CONFIG; this
// module only decides which pattern each game event plays.
//
// Sound is a nicety, never a dependency: every WebAudio call sits
// inside try/catch, and ensureAudio() checks the sound switch
// first, so a browser without audio (or a thrown error) can never
// break a move.

import { CONFIG } from "./config.js";

export class AudioPlayer {
  // getSoundEnabled is a callback (not a plain boolean) because the
  // sound switch lives on the game state and can change after this
  // player is built — asking each time keeps the two in sync.
  constructor(getSoundEnabled) {
    this.getSoundEnabled = getSoundEnabled;
    this.audioCtx = null;
  }

  // The one shared AudioContext, created lazily on the first sound
  // (browsers only allow audio after a user gesture, and the first
  // move is one) and resumed if the browser suspended it. Returns
  // null when sound is muted or WebAudio is unavailable, so every
  // caller can simply bail out.
  ensureAudio() {
    if (!this.getSoundEnabled()) return null;
    try {
      if (!this.audioCtx) {
        this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (this.audioCtx.state === "suspended") this.audioCtx.resume();
      return this.audioCtx;
    } catch (e) {
      return null; // sound is a nicety; never break the game for it
    }
  }

  // A plain pitched tone — used only for the check / win / lose
  // chimes that sit on top of the move ring.
  beep(freq, dur, type, gain) {
    const ctx = this.ensureAudio();
    if (!ctx) return;
    try {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(gain || 0.08, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(CONFIG.BEEP_FADE, ctx.currentTime + dur);
      o.connect(g);
      g.connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + dur);
    } catch (e) { /* sound is a nicety; never break the game for it */ }
  }

  // The move sound itself: a quick bell-like ring, built from
  // four sine partials that all start together —
  //   1. the fundamental (C6, 1046.5 Hz), which carries the
  //      pitch and rings the longest;
  //   2. three quieter, higher partials that fade faster, the
  //      way the bright overtones of a struck bell die away
  //      first and leave the pure tone behind.
  // The whole ring is over in well under half a second, so it
  // marks the move without lingering into the next one. C6 also
  // sits in the same C-major family as the check / win / lose
  // chimes below, so those notes blend with the ring instead
  // of clashing with it. `strength` scales the whole thing
  // (captures use a little more than 1).
  moveRing(strength) {
    const ctx = this.ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const level = strength || 1;
      // [frequency in Hz, peak gain, seconds until silent]
      for (const partial of CONFIG.RING_PARTIALS) {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = partial[0];
        // A 5 ms attack keeps the ring from starting with a
        // click, then an exponential decay lets it fade the
        // way a real bell does — fast at first, then trailing
        // off into silence.
        gain.gain.setValueAtTime(CONFIG.BEEP_FADE, now);
        gain.gain.exponentialRampToValueAtTime(partial[1] * level, now + CONFIG.RING_ATTACK_S);
        gain.gain.exponentialRampToValueAtTime(CONFIG.BEEP_FADE, now + partial[2]);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + partial[2] + CONFIG.RING_STOP_EXTRA_S);
      }
    } catch (e) { /* sound is a nicety; never break the game for it */ }
  }

  // Which sound a finished move makes. The ring always plays —
  // every move, by either player, ends with it — and the special
  // cases only add to it (or, for a capture, ring it stronger).
  play(kind) {
    if (kind === "capture") {
      this.moveRing(CONFIG.CAPTURE_STRENGTH);
    } else if (kind === "check") {
      this.moveRing(1);
      setTimeout(() => { this.beep(CONFIG.CHECK_FREQ, CONFIG.CHECK_DUR, "sine", CONFIG.CHECK_GAIN); }, CONFIG.CHECK_FIRST_DELAY_MS);
      setTimeout(() => { this.beep(CONFIG.CHECK_FREQ, CONFIG.CHECK_SECOND_DUR, "sine", CONFIG.CHECK_SECOND_GAIN); }, CONFIG.CHECK_SECOND_DELAY_MS);
    } else if (kind === "win") {
      this.moveRing(1);
      CONFIG.WIN_FREQS.forEach((f, i) => {
        setTimeout(() => { this.beep(f, CONFIG.WIN_DUR, "sine", CONFIG.WIN_GAIN); }, CONFIG.WIN_SOUND_START_MS + i * CONFIG.WIN_SOUND_STEP_MS);
      });
    } else if (kind === "lose") {
      this.moveRing(1);
      CONFIG.LOSE_FREQS.forEach((f, i) => {
        setTimeout(() => { this.beep(f, CONFIG.LOSE_DUR, "sine", CONFIG.LOSE_GAIN); }, CONFIG.WIN_SOUND_START_MS + i * CONFIG.WIN_SOUND_STEP_MS);
      });
    } else {
      this.moveRing(1); // plain move
    }
  }
}
