/**
 * Small interface sounds, synthesized with Web Audio so nothing is bundled or
 * downloaded. They are short and quiet and can be turned off under Appearance.
 *
 *   bin     a soft paper rustle and a low tap, when something moves to the bin
 *   empty   a longer crumple, when the bin is emptied
 *   restore a gentle rising tone, when something comes back
 */
import { getSettings } from "./settings";

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (!getSettings().sounds) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function noiseBuffer(c: AudioContext, seconds: number): AudioBuffer {
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * seconds), c.sampleRate);
  const data = buf.getChannelData(0);
  // Brown-ish noise: softer and more papery than white noise.
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.04 * white) / 1.04;
    data[i] = last * 3.5 + white * 0.25;
  }
  return buf;
}

/** One rustle grain: filtered noise with a fast attack and a short tail. */
function grain(c: AudioContext, out: AudioNode, at: number, dur: number, from: number, to: number, level: number) {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c, dur + 0.05);
  const band = c.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = 0.9;
  band.frequency.setValueAtTime(from, at);
  band.frequency.exponentialRampToValueAtTime(to, at + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(level, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(band).connect(g).connect(out);
  src.start(at);
  src.stop(at + dur + 0.05);
}

function tap(c: AudioContext, out: AudioNode, at: number, level: number) {
  const o = c.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(150, at);
  o.frequency.exponentialRampToValueAtTime(62, at + 0.14);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(level, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
  o.connect(g).connect(out);
  o.start(at);
  o.stop(at + 0.2);
}

function master(c: AudioContext, volume: number): GainNode {
  const g = c.createGain();
  g.gain.value = volume;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 6000;
  g.connect(lp).connect(c.destination);
  return g;
}

export function playBin() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  const out = master(c, 0.5);
  grain(c, out, t, 0.11, 3200, 900, 0.22);
  grain(c, out, t + 0.05, 0.09, 2400, 700, 0.16);
  tap(c, out, t + 0.1, 0.2);
}

export function playEmpty() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  const out = master(c, 0.5);
  // A crumple is many small crackles with slightly random timing and pitch.
  for (let i = 0; i < 9; i++) {
    const at = t + i * 0.036 + Math.random() * 0.02;
    const f = 1800 + Math.random() * 2200;
    grain(c, out, at, 0.05 + Math.random() * 0.05, f, f * 0.4, 0.12 + Math.random() * 0.1);
  }
  tap(c, out, t + 0.36, 0.16);
}

export function playRestore() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  const out = master(c, 0.35);
  const o = c.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(587, t);
  o.frequency.exponentialRampToValueAtTime(880, t + 0.12);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.3);
}
