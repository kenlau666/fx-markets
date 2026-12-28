// The sound engine: one WebAudio context with a bus for effects and one for music. There are
// no audio files: every sound is made here. Adapted from Bot Brawl, by the same author.
//
// Sound is off until the visitor turns it on. Browsers only start audio after a click or a
// key, so when it was left on last time, the first one of those wakes it up.
import { useSyncExternalStore } from "react";

const SOUND_KEY = "fx-markets.sound";
const MUSIC_KEY = "fx-markets.music";
const MUSIC_LEVEL = 0.4;

export const soundOn = () => localStorage.getItem(SOUND_KEY) === "on";
export const musicOn = () => soundOn() && localStorage.getItem(MUSIC_KEY) === "on";

let ctx: AudioContext | null = null;
let effects: GainNode;
let music: GainNode;
let hiss: AudioBuffer;

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => { listeners.delete(f); };
};
export const useSoundOn = () => useSyncExternalStore(subscribe, soundOn);
export const useMusicOn = () => useSyncExternalStore(subscribe, musicOn);

export function setSound(on: boolean) {
  localStorage.setItem(SOUND_KEY, on ? "on" : "off");
  if (on) wake();
  else {
    window.speechSynthesis?.cancel();
    void ctx?.suspend();
  }
  changed();
}

export function setMusic(on: boolean) {
  localStorage.setItem(MUSIC_KEY, on ? "on" : "off");
  if (ctx) music.gain.setTargetAtTime(on ? MUSIC_LEVEL : 0, ctx.currentTime, 0.1);
  changed();
}

function wake() {
  if (!soundOn() || ctx?.state === "running") return;
  try {
    ctx ??= build();
    void ctx.resume();
  } catch { /* no audio on this device */ }
}
for (const event of ["pointerdown", "keydown"]) addEventListener(event, wake, { capture: true, passive: true });

function build(): AudioContext {
  const a = new AudioContext();
  const squeeze = a.createDynamicsCompressor(); // loud without clipping
  squeeze.threshold.value = -16;
  squeeze.ratio.value = 5;
  squeeze.connect(a.destination);
  effects = a.createGain();
  effects.gain.value = 0.8;
  effects.connect(squeeze);
  music = a.createGain();
  music.gain.value = musicOn() ? MUSIC_LEVEL : 0;
  music.connect(squeeze);
  hiss = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
  const samples = hiss.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  return a;
}

/** The running context, or null while sound is off or hasn't been woken. Then sounds are skipped. */
export const live = () => (soundOn() && ctx?.state === "running" ? ctx : null);

interface Common {
  /** Seconds from now, or an absolute time on the context's clock. */
  at?: number;
  when?: number;
  volume?: number;
  attack?: number;
  music?: boolean;
}

/** Fade in and out, so that nothing clicks. */
function envelope(a: AudioContext, start: number, length: number, o: Common) {
  const g = a.createGain();
  const attack = o.attack ?? 0.004;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(o.volume ?? 0.4, start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(length, attack + 0.01));
  g.connect(o.music ? music : effects);
  return g;
}

export function tone(frequency: number, length: number, o: Common & { type?: OscillatorType; to?: number } = {}) {
  const a = live();
  if (!a) return;
  const start = o.when ?? a.currentTime + (o.at ?? 0);
  const wave = a.createOscillator();
  wave.type = o.type ?? "square";
  wave.frequency.setValueAtTime(frequency, start);
  if (o.to) wave.frequency.exponentialRampToValueAtTime(o.to, start + length);
  wave.connect(envelope(a, start, length, o));
  wave.start(start);
  wave.stop(start + length + 0.05);
}

export function noise(length: number, o: Common & { filter?: BiquadFilterType; frequency?: number; to?: number; q?: number } = {}) {
  const a = live();
  if (!a) return;
  const start = o.when ?? a.currentTime + (o.at ?? 0);
  const source = a.createBufferSource();
  source.buffer = hiss;
  source.loop = true;
  const filter = a.createBiquadFilter();
  filter.type = o.filter ?? "highpass";
  filter.Q.value = o.q ?? 1;
  filter.frequency.setValueAtTime(o.frequency ?? 1000, start);
  if (o.to) filter.frequency.exponentialRampToValueAtTime(o.to, start + length);
  source.connect(filter).connect(envelope(a, start, length, o));
  source.start(start, Math.random());
  source.stop(start + length + 0.05);
}

/** The announcer's voice. Only voices on the device itself: some browsers send text to a server for others. */
export function say(text: string) {
  if (!live() || !window.speechSynthesis) return;
  const voices = speechSynthesis.getVoices().filter((v) => v.localService && v.lang.startsWith("en"));
  if (!voices.length) return;
  const line = new SpeechSynthesisUtterance(text);
  line.voice = voices.find((v) => /Daniel|David|Alex|Aaron|Arthur/.test(v.name)) ?? voices[0];
  line.pitch = 0.55;
  line.rate = 1;
  speechSynthesis.cancel();
  speechSynthesis.speak(line);
}
