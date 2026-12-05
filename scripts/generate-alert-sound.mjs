// Writes public/sounds/alert.wav, the in-app alert sound (Part 4b): two soft notes (A5 → E6), 0.4 s, mono 16-bit
// 22.05 kHz, generated here so there is no licence to track. Run: node scripts/generate-alert-sound.mjs

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 22050;
const NOTES = [
  { freq: 880, start: 0, length: 0.16 },
  { freq: 1318.5, start: 0.13, length: 0.27 },
];
const total = Math.ceil(RATE * 0.42);
const samples = new Float32Array(total);
for (const note of NOTES) {
  const from = Math.floor(note.start * RATE);
  const count = Math.floor(note.length * RATE);
  for (let i = 0; i < count && from + i < total; i++) {
    const t = i / RATE;
    const attack = Math.min(1, t / 0.008); // no click at the start
    const decay = Math.exp(-t * 9); // bell-like fade
    const tone = Math.sin(2 * Math.PI * note.freq * t) + 0.25 * Math.sin(4 * Math.PI * note.freq * t);
    samples[from + i] += 0.32 * attack * decay * tone;
  }
}

const data = Buffer.alloc(total * 2);
samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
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
