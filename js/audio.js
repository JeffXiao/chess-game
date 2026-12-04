// js/audio.js — tiny WebAudio blips, no audio files.
//
// The original game had no sound files at all: every sound is one
// oscillator fading out, so the game stays a single download with
// nothing to load. All frequencies, durations and gains come from
// CONFIG; this module only decides which blip pattern each game
// event plays.
//
// Sound is a nicety, never a dependency: every WebAudio call sits
// inside try/catch, and beep() checks the sound switch first, so a
// browser without audio (or a thrown error) can never break a move.

import { CONFIG } from "./config.js";

export class AudioPlayer {
  // getSoundEnabled is a callback (not a plain boolean) because the
  // sound switch lives on the game state and can change after this
  // player is built — asking each time keeps the two in sync.
  constructor(getSoundEnabled) {
    this.getSoundEnabled = getSoundEnabled;
    this.audioCtx = null;
  }

  beep(freq, dur, type, gain) {
    // Respect the sound switch before touching any audio hardware.
    if (!this.getSoundEnabled()) return;
    try {
      if (!this.audioCtx) {
        this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (this.audioCtx.state === "suspended") this.audioCtx.resume();
      const o = this.audioCtx.createOscillator();
      const g = this.audioCtx.createGain();
      o.type = type || "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(gain || 0.08, this.audioCtx.currentTime);
      // Fade to (near) silence instead of stopping abruptly, so
      // the blip ends cleanly instead of clicking.
      g.gain.exponentialRampToValueAtTime(CONFIG.BEEP_FADE, this.audioCtx.currentTime + dur);
      o.connect(g);
      g.connect(this.audioCtx.destination);
      o.start();
      o.stop(this.audioCtx.currentTime + dur);
    } catch (e) {
      // Sound is a nicety; never break the game for it.
    }
  }

  // One named sound per game event. The pattern (single blip, double
  // blip, rising/falling arpeggio) is what the player recognises.
  play(kind) {
    if (kind === "capture") {
      this.beep(CONFIG.CAPTURE_FREQ, CONFIG.CAPTURE_DUR, "square", CONFIG.CAPTURE_GAIN);
    } else if (kind === "check") {
      // Check is a double blip: the second, quieter one lands a
      // beat later so it reads as an alert, not a single note.
      this.beep(CONFIG.CHECK_FREQ, CONFIG.CHECK_DUR, "sine", CONFIG.CHECK_GAIN);
      setTimeout(() => {
        this.beep(CONFIG.CHECK_FREQ, CONFIG.CHECK_SECOND_DUR, "sine", CONFIG.CHECK_SECOND_GAIN);
      }, CONFIG.CHECK_SOUND_GAP_MS);
    } else if (kind === "win") {
      // Rising arpeggio for a win…
      CONFIG.WIN_FREQS.forEach((f, i) => {
        setTimeout(() => { this.beep(f, CONFIG.WIN_DUR, "sine", CONFIG.WIN_GAIN); }, i * CONFIG.WIN_SOUND_STEP_MS);
      });
    } else if (kind === "lose") {
      // …falling arpeggio for a loss.
      CONFIG.LOSE_FREQS.forEach((f, i) => {
        setTimeout(() => { this.beep(f, CONFIG.LOSE_DUR, "sine", CONFIG.LOSE_GAIN); }, i * CONFIG.WIN_SOUND_STEP_MS);
      });
    } else {
      // Plain move.
      this.beep(CONFIG.MOVE_FREQ, CONFIG.MOVE_DUR, "sine", CONFIG.MOVE_GAIN);
    }
  }
}
