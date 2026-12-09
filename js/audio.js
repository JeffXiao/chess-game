// js/audio.js — the wooden move thock, built with WebAudio; no audio files.
//
// The move sound is a wooden click/thock, built from three short
// layers that all start together:
//   1. a burst of noise through a band-pass filter: the sharp
//      "click" of wood meeting wood;
//   2. a low sine thump whose pitch drops as it fades: the
//      weight of the piece landing;
//   3. a faint mid-range resonance: the hollow body of the piece.
// Together they last about a sixth of a second. `strength` scales
// the whole thing (captures use a little more than 1).
// Check / checkmate add short sine chimes on top of the thock;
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
  // chimes that sit on top of the move thock.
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

  // The move sound itself: three layers, all starting together.
  moveThock(strength) {
    const ctx = this.ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const level = strength || 1;

      // 1) The click: decaying noise, band-passed to the bright
      //    range where a wooden tap speaks.
      const clickDur = CONFIG.THOCK_CLICK_DUR;
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * clickDur), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        // Random samples, fading out across the burst so it
        // starts with a snap and dies away instead of buzzing.
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2);
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const band = ctx.createBiquadFilter();
      band.type = "bandpass";
      band.frequency.value = CONFIG.THOCK_CLICK_FREQ;
      band.Q.value = CONFIG.THOCK_CLICK_Q;
      const clickGain = ctx.createGain();
      clickGain.gain.setValueAtTime(CONFIG.THOCK_CLICK_GAIN * level, now);
      clickGain.gain.exponentialRampToValueAtTime(CONFIG.BEEP_FADE, now + clickDur);
      noise.connect(band);
      band.connect(clickGain);
      clickGain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + clickDur + 0.02);

      // 2) The thump: a low sine that drops in pitch as it decays,
      //    like the board absorbing the piece's weight.
      const thump = ctx.createOscillator(), thumpGain = ctx.createGain();
      thump.type = "sine";
      thump.frequency.setValueAtTime(CONFIG.THOCK_THUMP_START_FREQ, now);
      thump.frequency.exponentialRampToValueAtTime(CONFIG.THOCK_THUMP_END_FREQ, now + CONFIG.THOCK_THUMP_PITCH_DUR);
      thumpGain.gain.setValueAtTime(CONFIG.THOCK_THUMP_GAIN * level, now);
      thumpGain.gain.exponentialRampToValueAtTime(CONFIG.BEEP_FADE, now + CONFIG.THOCK_THUMP_GAIN_DUR);
      thump.connect(thumpGain);
      thumpGain.connect(ctx.destination);
      thump.start(now);
      thump.stop(now + CONFIG.THOCK_THUMP_STOP);

      // 3) The body: a quiet, quickly-fading mid resonance so the
      //    piece sounds hollow wood rather than a flat tap.
      const body = ctx.createOscillator(), bodyGain = ctx.createGain();
      body.type = "triangle";
      body.frequency.setValueAtTime(CONFIG.THOCK_BODY_START_FREQ, now);
      body.frequency.exponentialRampToValueAtTime(CONFIG.THOCK_BODY_END_FREQ, now + CONFIG.THOCK_BODY_PITCH_DUR);
      bodyGain.gain.setValueAtTime(CONFIG.THOCK_BODY_GAIN * level, now);
      bodyGain.gain.exponentialRampToValueAtTime(CONFIG.BEEP_FADE, now + CONFIG.THOCK_BODY_GAIN_DUR);
      body.connect(bodyGain);
      bodyGain.connect(ctx.destination);
      body.start(now);
      body.stop(now + CONFIG.THOCK_BODY_STOP);
    } catch (e) { /* sound is a nicety; never break the game for it */ }
  }

  // Which sound a finished move makes. The thock always plays —
  // every move is a piece set down on the board — and the special
  // cases only add to it (or, for a capture, land it heavier).
  play(kind) {
    if (kind === "capture") {
      this.moveThock(CONFIG.CAPTURE_STRENGTH);
    } else if (kind === "check") {
      this.moveThock(1);
      setTimeout(() => { this.beep(CONFIG.CHECK_FREQ, CONFIG.CHECK_DUR, "sine", CONFIG.CHECK_GAIN); }, CONFIG.CHECK_FIRST_DELAY_MS);
      setTimeout(() => { this.beep(CONFIG.CHECK_FREQ, CONFIG.CHECK_SECOND_DUR, "sine", CONFIG.CHECK_SECOND_GAIN); }, CONFIG.CHECK_SECOND_DELAY_MS);
    } else if (kind === "win") {
      this.moveThock(1);
      CONFIG.WIN_FREQS.forEach((f, i) => {
        setTimeout(() => { this.beep(f, CONFIG.WIN_DUR, "sine", CONFIG.WIN_GAIN); }, CONFIG.WIN_SOUND_START_MS + i * CONFIG.WIN_SOUND_STEP_MS);
      });
    } else if (kind === "lose") {
      this.moveThock(1);
      CONFIG.LOSE_FREQS.forEach((f, i) => {
        setTimeout(() => { this.beep(f, CONFIG.LOSE_DUR, "sine", CONFIG.LOSE_GAIN); }, CONFIG.WIN_SOUND_START_MS + i * CONFIG.WIN_SOUND_STEP_MS);
      });
    } else {
      this.moveThock(1); // plain move
    }
  }
}
