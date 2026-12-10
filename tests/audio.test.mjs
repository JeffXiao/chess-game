// Chess — audio tests with a stubbed WebAudio.
//
// The ring is synthesized with WebAudio, so there is no audio file
// to compare: instead the test stubs the AudioContext, plays each
// kind of move sound, and counts the oscillators it builds. The
// stub records every oscillator and gain node it hands out, so the
// test proves the ring's four partials (and only those) are built
// for a move, and that a capture rings the same four partials
// stronger. The check / win / lose chimes are scheduled with
// setTimeout, so those tests wait for them and count the extra
// beeps. No real audio hardware is touched.

import test from "node:test";
import assert from "node:assert/strict";

function makeParam() {
  const calls = [];
  return {
    value: 0,
    _calls: calls,
    setValueAtTime(v) { calls.push(["set", v]); },
    exponentialRampToValueAtTime(v) { calls.push(["ramp", v]); },
    linearRampToValueAtTime(v) { calls.push(["linear", v]); },
  };
}
function makeOsc() {
  return {
    type: "",
    frequency: makeParam(),
    connect() {},
    // The fanfare schedules every note on the audio clock in one
    // go (no setTimeout chain), so the start/stop times each
    // oscillator is given prove the scheduling, not just the pitch.
    starts: [],
    stops: [],
    start(t) { this.starts.push(t); },
    stop(t) { this.stops.push(t); },
  };
}
function makeGain() {
  return { gain: makeParam(), connect() {} };
}

// Every node the fake context hands out, in creation order: each
// ring partial creates an oscillator then a gain, so gains[0]
// belongs to the first (fundamental) oscillator.
let created = [];
function installFakeAudio() {
  created = [];
  globalThis.window = {
    AudioContext: class {
      constructor() {
        this.currentTime = 0;
        this.state = "running";
        this.sampleRate = 44100;
        this.destination = {};
      }
      createOscillator() {
        const o = makeOsc();
        created.push({ kind: "osc", node: o });
        return o;
      }
      createGain() {
        const g = makeGain();
        created.push({ kind: "gain", node: g });
        return g;
      }
      createBuffer() { return { getChannelData: () => new Float32Array(0) }; }
      createBufferSource() { return { connect() {}, start() {}, stop() {} }; }
      createBiquadFilter() { return { type: "", frequency: makeParam(), Q: makeParam(), connect() {} }; }
      resume() {}
    },
  };
}

const { AudioPlayer } = await import("../js/audio.js");
const { CONFIG } = await import("../js/config.js");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const oscs = () => created.filter((c) => c.kind === "osc").map((c) => c.node);
const gains = () => created.filter((c) => c.kind === "gain").map((c) => c.node);
// The peak of a gain's envelope: its first exponential ramp
// (the set at the start is the near-silent attack floor).
const peakOf = (gainNode) => gainNode.gain._calls.find((c) => c[0] === "ramp")[1];

test("CONFIG carries the ring's four partials, C6 first and longest", () => {
  assert.deepEqual(CONFIG.RING_PARTIALS, [
    [1046.5, 0.18, 0.38],
    [2093, 0.07, 0.22],
    [2637, 0.04, 0.14],
    [3520, 0.02, 0.09],
  ]);
  assert.equal(CONFIG.RING_ATTACK_S, 0.005);
  // No thock left: the wooden sound is gone, not just unused.
  assert.equal(CONFIG.THOCK_CLICK_FREQ, undefined);
  assert.equal(CONFIG.THOCK_THUMP_START_FREQ, undefined);
  assert.equal(CONFIG.THOCK_BODY_START_FREQ, undefined);
  assert.equal(typeof AudioPlayer.prototype.moveThock, "undefined");
});

test("CONFIG carries the win fanfare: rising C-E-G, held high C over a chord", () => {
  assert.deepEqual(CONFIG.FANFARE_MELODY, [
    [523.25, 0, 0.20, 0.15],
    [659.25, 0.17, 0.20, 0.15],
    [783.99, 0.34, 0.24, 0.16],
    [1046.5, 0.56, 0.95, 0.18],
    [1318.5, 1.18, 0.38, 0.08],
    [1568.0, 1.36, 0.55, 0.07],
  ]);
  assert.deepEqual(CONFIG.FANFARE_CHORD, [
    [261.63, 0.56, 0.95, 0.09],
    [523.25, 0.56, 0.95, 0.06],
    [659.25, 0.56, 0.95, 0.06],
    [783.99, 0.56, 0.95, 0.06],
  ]);
  assert.equal(CONFIG.FANFARE_START_DELAY_S, 0.14);
  // The old three-note win arpeggio is gone, not just unused.
  assert.equal(CONFIG.WIN_FREQS, undefined);
  assert.equal(CONFIG.WIN_DUR, undefined);
  assert.equal(CONFIG.WIN_GAIN, undefined);
});

test("a plain move rings four sine partials and nothing else", () => {
  installFakeAudio();
  const player = new AudioPlayer(() => true);
  player.play("move");
  assert.equal(oscs().length, 4);
  assert.deepEqual(oscs().map((o) => o.frequency.value), [1046.5, 2093, 2637, 3520]);
  assert.ok(oscs().every((o) => o.type === "sine"));
  assert.ok(Math.abs(peakOf(gains()[0]) - 0.18) < 1e-9, `fundamental peak ${peakOf(gains()[0])}`);
});

test("a capture rings the same four partials, stronger", () => {
  installFakeAudio();
  const player = new AudioPlayer(() => true);
  player.play("capture");
  assert.equal(oscs().length, 4);
  assert.deepEqual(oscs().map((o) => o.frequency.value), [1046.5, 2093, 2637, 3520]);
  // The capture's peak is the plain ring's times CAPTURE_STRENGTH.
  const expected = 0.18 * CONFIG.CAPTURE_STRENGTH;
  assert.ok(Math.abs(peakOf(gains()[0]) - expected) < 1e-9, `capture peak ${peakOf(gains()[0])}`);
});

test("check adds two 660 Hz beeps on top of the ring", async () => {
  installFakeAudio();
  const player = new AudioPlayer(() => true);
  player.play("check");
  assert.equal(oscs().length, 4); // the ring, at once
  await sleep(400); // both delayed beeps have fired by 240 ms
  assert.equal(oscs().length, 6);
  assert.deepEqual(oscs().slice(4).map((o) => o.frequency.value), [660, 660]);
});

test("win rings the two-second fanfare over a stronger ring", () => {
  installFakeAudio();
  const player = new AudioPlayer(() => true);
  player.play("win");
  // No waiting: the fanfare is scheduled on the audio clock in
  // one go, so every note is built at once — 4 ring partials +
  // 10 fanfare notes (6 melody + 4 chord) × 2 oscillators each
  // (triangle note + sine octave harmonic).
  assert.equal(oscs().length, 24);
  // The ring first, stronger than a plain move.
  assert.deepEqual(oscs().slice(0, 4).map((o) => o.frequency.value), [1046.5, 2093, 2637, 3520]);
  assert.ok(oscs().slice(0, 4).every((o) => o.type === "sine"));
  assert.ok(Math.abs(peakOf(gains()[0]) - 0.18 * CONFIG.CAPTURE_STRENGTH) < 1e-9);
  // Then the fanfare: each note a triangle with a quiet sine
  // octave on top, in melody-then-chord order.
  const fanfare = oscs().slice(4);
  assert.deepEqual(fanfare.map((o) => o.frequency.value), [
    523.25, 1046.5, 659.25, 1318.5, 783.99, 1567.98, 1046.5, 2093, 1318.5, 2637,
    1568, 3136, 261.63, 523.26, 523.25, 1046.5, 659.25, 1318.5, 783.99, 1567.98,
  ]);
  assert.deepEqual(
    fanfare.map((o) => o.type),
    Array.from({ length: 10 }, () => ["triangle", "sine"]).flat(),
  );
  // The first melody note (C5) peaks at its table gain, its
  // harmonic at 0.32x — the fanfare's brass colour.
  assert.ok(Math.abs(peakOf(gains()[4]) - 0.15) < 1e-9, `C5 peak ${peakOf(gains()[4])}`);
  assert.ok(Math.abs(peakOf(gains()[5]) - 0.15 * CONFIG.FANFARE_HARMONIC_GAIN) < 1e-9);
  // Scheduling: the first note starts at currentTime + the
  // start delay (the stub's clock is 0), the held high C at
  // 0.14 + 0.56, and the last note stops just past two seconds.
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(close(fanfare[0].starts[0], CONFIG.FANFARE_START_DELAY_S), `first start ${fanfare[0].starts[0]}`);
  assert.ok(close(fanfare[6].starts[0], CONFIG.FANFARE_START_DELAY_S + 0.56), `held C start ${fanfare[6].starts[0]}`);
  const lastStop = Math.max(...fanfare.map((o) => o.stops[0]));
  assert.ok(lastStop > 2 && lastStop < 2.1, `last stop ${lastStop}`);
});

test("lose rings the descending chime over the plain ring", async () => {
  installFakeAudio();
  const player = new AudioPlayer(() => true);
  player.play("lose");
  await sleep(600);
  assert.equal(oscs().length, 7);
  assert.deepEqual(oscs().slice(4).map((o) => o.frequency.value), [392, 330, 262]);
});

test("muted: no sound at all is built", () => {
  installFakeAudio();
  const player = new AudioPlayer(() => false);
  player.play("move");
  player.play("capture");
  player.play("win");
  assert.equal(created.length, 0);
});
