// Draws the app icons in public/icons (Part 4b PWA). Run once after changing the mark: node scripts/generate-icons.mjs
// Uses sharp, which Next.js already installs for image optimisation; not part of the app build.
// The mark: a white speech bubble with three dots on the brand colour (#2f62f0, visual direction --brand).

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const BRAND = "#2f62f0";
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
mkdirSync(out, { recursive: true });

/** The bubble drawn in a 100×100 box, scaled to `scale` of the canvas and centred. */
function mark(scale, color, dots) {
  const offset = (100 - 100 * scale) / 2;
  return `<g transform="translate(${offset} ${offset}) scale(${scale})">
    <path d="M20 22h60a10 10 0 0 1 10 10v32a10 10 0 0 1-10 10H44l-16 14v-14h-8a10 10 0 0 1-10-10V32a10 10 0 0 1 10-10z" fill="${color}"/>
    <circle cx="35" cy="48" r="5.5" fill="${dots}"/><circle cx="50" cy="48" r="5.5" fill="${dots}"/><circle cx="65" cy="48" r="5.5" fill="${dots}"/>
  </g>`;
}

const svg = (body, background) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${background}${body}</svg>`;

const files = [
  // "any": rounded square, the bubble fills most of it.
  ["icon-192.png", 192, svg(mark(0.78, "#ffffff", BRAND), `<rect width="100" height="100" rx="22" fill="${BRAND}"/>`)],
  ["icon-512.png", 512, svg(mark(0.78, "#ffffff", BRAND), `<rect width="100" height="100" rx="22" fill="${BRAND}"/>`)],
  // "maskable": full bleed; the bubble stays inside the 80 % safe zone the OS may crop to.
  ["icon-maskable-512.png", 512, svg(mark(0.6, "#ffffff", BRAND), `<rect width="100" height="100" fill="${BRAND}"/>`)],
  // Android status-bar badge: white shape on transparent (Android uses the alpha channel only).
  ["badge-96.png", 96, svg(mark(0.9, "#ffffff", "transparent"), "")],
];

for (const [name, size, source] of files) {
  await sharp(Buffer.from(source)).resize(size, size).png({ compressionLevel: 9 }).toFile(join(out, name));
  console.log(`wrote public/icons/${name}`);
}
