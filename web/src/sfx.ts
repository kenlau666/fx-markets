// What each moment sounds like. No sound may depend on a pick that is still sealed: choosing
// above and choosing below sound the same.
import { noise, tone } from "./audio";

const thud = (at = 0, volume = 0.9) => {
  tone(120, 0.35, { type: "sine", to: 38, at, volume });
  noise(0.12, { filter: "lowpass", frequency: 1800, to: 200, at, volume: volume * 0.5 });
};
const crack = (at = 0) => {
  noise(0.05, { frequency: 2600, at, volume: 0.6 });
  noise(0.09, { filter: "bandpass", frequency: 1500, q: 3, at: at + 0.05, volume: 0.5 });
  tone(240, 0.09, { type: "triangle", to: 90, at, volume: 0.5 });
};
const rustle = (at = 0) => noise(0.3, { filter: "bandpass", frequency: 1200, to: 4200, q: 0.8, attack: 0.1, at, volume: 0.25 });
const notes = (frequencies: number[], step: number, length: number, volume: number, type: OscillatorType = "square") =>
  frequencies.forEach((f, i) => tone(f, i === frequencies.length - 1 ? length * 3 : length, { type, at: i * step, volume }));

export const sfx = {
  on: () => notes([523, 784], 0.08, 0.1, 0.25),
  click: () => tone(620, 0.05, { volume: 0.18 }),
  /** Picking a side. The same for both. */
  pick: () => {
    tone(330, 0.16, { type: "sawtooth", to: 660, volume: 0.25 });
    thud(0.03, 0.5);
  },
  /** In step with the "sealing" envelope: the slip goes in, the flap shuts, the wax lands. */
  seal: () => {
    rustle(0.45);
    noise(0.08, { filter: "lowpass", frequency: 900, at: 1.15, volume: 0.35 });
    noise(0.22, { frequency: 500, to: 3000, attack: 0.2, at: 1.4, volume: 0.2 });
    thud(1.64);
  },
  /** The bet is on the chain. */
  sealed: () => notes([392, 523, 784], 0.09, 0.14, 0.28),
  failed: () => notes([220, 185], 0.14, 0.2, 0.3, "triangle"),
  /** Someone's bet lands while you watch. */
  arrive: () => { rustle(); thud(0.4, 0.5); },
  lastMinute: () => notes([880, 880], 0.16, 0.1, 0.25),
  tick: (last: boolean) => tone(last ? 1320 : 880, last ? 0.16 : 0.07, { volume: last ? 0.35 : 0.25 }),
  closed: () => {
    thud();
    for (const at of [0, 0.28]) for (const [f, volume] of [[784, 0.4], [1568, 0.15]]) tone(f, 0.9, { type: "sine", at, volume });
  },
  /** Waiting for the key: a heartbeat. */
  heart: () => { tone(62, 0.14, { type: "sine", volume: 0.8 }); tone(55, 0.16, { type: "sine", at: 0.2, volume: 0.6 }); },
  open: () => {
    noise(0.8, { filter: "bandpass", frequency: 300, to: 5000, attack: 0.6, volume: 0.4 });
    thud(0.8);
  },
  /** One seal breaks. Later ones are higher, whichever side they are on. */
  crack: (n: number) => { crack(); tone(392 * 2 ** (Math.min(n, 12) / 12), 0.22, { at: 0.12, volume: 0.2 }); },
  settled: () => {
    thud(0, 1);
    noise(0.7, { filter: "lowpass", frequency: 2400, to: 140, volume: 0.5 });
    notes([392, 494, 587, 784], 0.1, 0.18, 0.3);
  },
  win: () => {
    notes([523, 659, 784, 1047, 784, 1047, 1319], 0.11, 0.2, 0.32);
    for (let i = 0; i < 12; i++) tone(i % 2 ? 1319 : 988, 0.12, { at: 0.3 + i * 0.08, volume: 0.12 });
  },
  lose: () => notes([392, 370, 349, 262], 0.24, 0.32, 0.35, "triangle"),
};
