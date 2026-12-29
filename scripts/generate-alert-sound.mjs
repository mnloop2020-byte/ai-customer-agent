// Writes public/sounds/alert.wav, the in-app alert sound: two rings of a soft four-note chime (C5 E5 G5 C6),
// 2.6 s, mono 16-bit 22.05 kHz, peak 85 %. Loud enough to notice in a busy clinic, calm enough not to startle
// (design: docs/superpowers/specs/2026-12-11-alert-sound-design.md). Generated here so there is no licence to
// track. Run: node scripts/generate-alert-sound.mjs

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 22050;
const LENGTH = 2.6; // seconds, including the reverb tail
const PEAK = 0.85; // of full scale: strong, with headroom so it never distorts
const RINGS = [0, 0.95]; // start of each ring, s
const NOTES = [
  { offset: 0, freq: 523.3 }, // C5
  { offset: 0.07, freq: 659.3 }, // E5
  { offset: 0.14, freq: 784 }, // G5
  { offset: 0.21, freq: 1046.5 }, // C6
];
// [ratio to the note, amplitude, how much faster than the note it fades] — gives a bell-like colour
const PARTIALS = [
  [1, 1, 1],
  [2, 0.25, 1.6],
  [3, 0.08, 2.2],
];
const DECAY = 2.6; // per second
const ATTACK = 0.012; // s, soft start (no click)
const DETUNE = 0.002; // two copies ±0.2 % apart: a gentle chorus, a fuller sound

function tone(freq, t) {
  let x = 0;
  for (const [ratio, amp, fade] of PARTIALS) {
    x += amp * Math.exp(-t * DECAY * (fade - 1)) * Math.sin(2 * Math.PI * freq * ratio * t);
  }
  return x;
}

/** Small Schroeder room reverb: four comb filters in parallel, then two all-pass filters. */
function reverb(dry) {
  const delay = (samples) => ({ d: samples, buf: new Float32Array(samples), i: 0 });
  const combs = [558, 594, 639, 678].map(delay);
  const allPasses = [278, 221].map(delay);
  const out = new Float32Array(dry.length);
  for (let n = 0; n < dry.length; n++) {
    let wet = 0;
    for (const c of combs) {
      const y = c.buf[c.i];
      c.buf[c.i] = dry[n] + y * 0.78;
      c.i = (c.i + 1) % c.d;
      wet += y;
    }
    wet /= combs.length;
    for (const a of allPasses) {
      const y = a.buf[a.i];
      const x = wet - 0.5 * y;
      a.buf[a.i] = x;
      a.i = (a.i + 1) % a.d;
      wet = y + 0.5 * x;
    }
    out[n] = dry[n] + 0.35 * wet;
  }
  return out;
}

const total = Math.ceil(RATE * LENGTH);
const dry = new Float32Array(total);
for (const ring of RINGS) {
  for (const note of NOTES) {
    const from = Math.floor((ring + note.offset) * RATE);
    for (let i = 0; from + i < total; i++) {
      const t = i / RATE;
      const envelope = Math.min(1, t / ATTACK) * Math.exp(-t * DECAY);
      if (envelope < 1e-4 && t > 0.1) break;
      dry[from + i] += envelope * 0.5 * (tone(note.freq * (1 - DETUNE), t) + tone(note.freq * (1 + DETUNE), t));
    }
  }
}
const samples = reverb(dry);
const fadeOut = Math.floor(RATE * 0.3); // the file ends in silence, not mid-tail
for (let i = 0; i < fadeOut; i++) samples[total - 1 - i] *= i / fadeOut;
const max = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

const data = Buffer.alloc(total * 2);
samples.forEach((v, i) => data.writeInt16LE(Math.round((v / max) * PEAK * 32767), i * 2));
const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + data.length, 4);
header.write("WAVE", 8);
header.write("fmt ", 12);
header.writeUInt32LE(16, 16); // PCM chunk size
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(1, 22); // mono
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28); // byte rate
header.writeUInt16LE(2, 32); // block align
header.writeUInt16LE(16, 34); // bits per sample
header.write("data", 36);
header.writeUInt32LE(data.length, 40);

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "sounds", "alert.wav");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.concat([header, data]));
console.log(`wrote public/sounds/alert.wav (${header.length + data.length} bytes)`);
