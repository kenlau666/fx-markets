// The music loop: a small step sequencer, played a moment ahead of the clock. It gets busier
// as betting runs out. It knows only the time left, nothing about the bets.
import { live, musicOn, noise, tone } from "./audio";

const TEMPO = 124;
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
const o = null;
// D minor, four bars: Dm, B flat, Gm, A.
const CHORDS = [[62, 65, 69], [58, 62, 65], [55, 58, 62], [57, 61, 64]];
const ROOTS = [38, 34, 31, 33];
const TUNE = [
  [74, o, o, 77, o, o, 76, o, 74, o, o, 69, o, o, 72, o],
  [74, o, o, 70, o, o, 74, o, 77, o, o, o, 76, o, 74, o],
  [70, o, o, 74, o, o, 79, o, 77, o, o, 74, o, o, 70, o],
  [73, o, o, 76, o, o, 81, o, 79, o, 76, o, 73, o, o, o],
];

/** 0: waiting for something. 1: betting is open. 2: the last minute. */
export type Intensity = 0 | 1 | 2;
let intensity: Intensity = 1;
let step = 0;
let next = 0;

export const setIntensity = (i: Intensity) => { intensity = i; };

function play(s: number, when: number, length: number) {
  const bar = Math.floor(s / 16) % 4;
  const beat = s % 16;
  const m = { when, music: true };
  if (beat % (intensity === 2 ? 2 : 4) === 0) tone(hz(ROOTS[bar] + (beat % 8 === 6 ? 12 : 0)), length * 1.7, { type: "triangle", volume: 0.5, ...m });
  if (beat % 2 === 0) tone(hz(CHORDS[bar][(beat / 2) % 3] + 12), length * 0.8, { volume: 0.05, ...m });
  const note = TUNE[bar][beat];
  if (note !== null && intensity > 0 && (intensity === 2 || Math.floor(s / 64) % 2)) tone(hz(note), length * 2.2, { volume: 0.1, ...m });
  if (intensity > 0 && beat % 8 === 0) tone(140, 0.13, { type: "sine", to: 42, volume: 0.7, ...m });
  if (intensity > 0 && beat % 8 === 4) noise(0.11, { frequency: 1600, volume: 0.22, ...m });
  if (intensity === 2 ? true : beat % 4 === 2) noise(0.03, { frequency: 7500, volume: 0.09, ...m });
}

setInterval(() => {
  const a = live();
  if (!a || !musicOn() || document.hidden) { next = 0; return; }
  const length = 60 / (TEMPO * (intensity === 2 ? 1.12 : 1)) / 4;
  if (next < a.currentTime) next = a.currentTime + 0.05;
  while (next < a.currentTime + 0.2) {
    play(step, next, length);
    next += length;
    step = (step + 1) % 128;
  }
}, 50);
