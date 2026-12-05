/* eslint-disable no-console */
// =============================================================================
// HAND SILHOUETTE MEASUREMENT
// =============================================================================
// Run with:  npm run measure:hand
//
// Reads assets/images/hand.png and reports the real position of the anatomy the
// Lorm alphabet is anchored to, in the same 0–100 percentage space that
// lib/lorm-map.ts uses. Use it to re-derive HAND_LANDMARKS whenever the hand
// image changes, instead of eyeballing coordinates.
// =============================================================================

import fs from "node:fs";
import path from "node:path";

import { PNG } from "pngjs";

const IMAGE_PATH = path.join(process.cwd(), "assets", "images", "hand.png");

const png = PNG.sync.read(fs.readFileSync(IMAGE_PATH));
const { width: W, height: H, data } = png;

console.log(`image: ${W} × ${H}\n`);

/** True where the hand (not background, not drop shadow) covers the pixel. */
function isHand(x: number, y: number): boolean {
  const i = (W * y + x) << 2;
  const r = data[i]!;
  const g = data[i + 1]!;
  const b = data[i + 2]!;
  const a = data[i + 3]!;
  if (a < 128) return false;
  // Skin is warm and mid-to-bright; the background is near-white and neutral,
  // the shadow is neutral grey. Require both brightness and a red-over-blue
  // bias so neither is mistaken for the hand.
  const warm = r - b;
  const bright = (r + g + b) / 3;
  return warm > 12 && bright > 60 && bright < 249;
}

const pct = (v: number, total: number) => ((v / total) * 100).toFixed(1);

// ─── ROW EXTENTS ─────────────────────────────────────────────────────────────

type Row = { y: number; left: number; right: number; count: number };
const rows: Row[] = [];

for (let y = 0; y < H; y += 1) {
  let left = -1;
  let right = -1;
  let count = 0;
  for (let x = 0; x < W; x += 1) {
    if (!isHand(x, y)) continue;
    if (left === -1) left = x;
    right = x;
    count += 1;
  }
  if (left !== -1) rows.push({ y, left, right, count });
}

const top = rows[0]!;
const bottom = rows[rows.length - 1]!;
console.log(`hand spans y ${top.y} (${pct(top.y, H)}%) → ${bottom.y} (${pct(bottom.y, H)}%)`);

// ─── FINGERTIPS ──────────────────────────────────────────────────────────────
// Walk the top edge column by column; each finger shows up as a run of columns
// whose topmost hand pixel is a local minimum.

const topEdge: Array<number | null> = [];
for (let x = 0; x < W; x += 1) {
  let found: number | null = null;
  for (let y = 0; y < H; y += 1) {
    if (isHand(x, y)) { found = y; break; }
  }
  topEdge.push(found);
}

// The fingers touch along the webbing, so the top edge is one continuous run.
// Fingertips are its local minima; the valleys between them are the finger
// bases (where a "short stroke down the finger" should end).
const WINDOW = 34;

function isLocalExtreme(x: number, kind: "min" | "max"): boolean {
  const t = topEdge[x];
  if (t === null) return false;
  for (let dx = -WINDOW; dx <= WINDOW; dx += 1) {
    const other = topEdge[x + dx];
    if (other === null) continue;
    if (kind === "min" && other < t) return false;
    if (kind === "max" && other > t) return false;
  }
  return true;
}

/** Collapse runs of equally-extreme columns into their midpoint. */
function collapse(xs: number[]): number[] {
  const out: number[] = [];
  let group: number[] = [];
  for (const x of xs) {
    if (group.length === 0 || x - group[group.length - 1]! <= 3) group.push(x);
    else { out.push(Math.round(group.reduce((a, b) => a + b, 0) / group.length)); group = [x]; }
  }
  if (group.length) out.push(Math.round(group.reduce((a, b) => a + b, 0) / group.length));
  return out;
}

const fingerBand = { from: 0, to: W - 1 };
const minima: number[] = [];
const maxima: number[] = [];
for (let x = fingerBand.from; x <= fingerBand.to; x += 1) {
  const t = topEdge[x];
  if (t === null || t > H * 0.5) continue;
  if (isLocalExtreme(x, "min")) minima.push(x);
  if (isLocalExtreme(x, "max")) maxima.push(x);
}

console.log("\nfinger tips (local minima of the upper edge):");
for (const x of collapse(minima)) {
  console.log(`  x ${pct(x, W)}%  y ${pct(topEdge[x]!, H)}%`);
}

console.log("\nfinger bases / webbing (local maxima of the upper edge):");
for (const x of collapse(maxima)) {
  console.log(`  x ${pct(x, W)}%  y ${pct(topEdge[x]!, H)}%`);
}

// ─── THUMB ───────────────────────────────────────────────────────────────────
// The thumb is the leftmost extremity of the silhouette.

let thumbX = W;
let thumbY = 0;
for (const row of rows) {
  if (row.y < H * 0.3 || row.y > H * 0.6) continue;
  if (row.left < thumbX) { thumbX = row.left; thumbY = row.y; }
}
console.log(`\nthumb tip (leftmost point): x ${pct(thumbX, W)}%  y ${pct(thumbY, H)}%`);

// ─── WRIST ───────────────────────────────────────────────────────────────────
// Below the palm the silhouette narrows sharply into the wrist, then widens
// again into the forearm. Find the narrowest row in the lower half.

const lower = rows.filter((r) => r.y > H * 0.55);
let widestPalm = lower[0]!;
for (const r of lower) {
  if (r.y < H * 0.75 && r.right - r.left > widestPalm.right - widestPalm.left) widestPalm = r;
}

let wrist = lower[0]!;
for (const r of lower) {
  if (r.y <= widestPalm.y) continue;
  if (r.right - r.left < wrist.right - wrist.left || wrist.y <= widestPalm.y) wrist = r;
}

console.log(
  `\nwidest palm row: y=${widestPalm.y} (${pct(widestPalm.y, H)}%)  width ${widestPalm.right - widestPalm.left}px`,
);
console.log(
  `wrist (narrowest below palm): y=${wrist.y} (${pct(wrist.y, H)}%)  ` +
    `x ${wrist.left}–${wrist.right} (${pct(wrist.left, W)}%–${pct(wrist.right, W)}%)  ` +
    `centre x ${pct((wrist.left + wrist.right) / 2, W)}%`,
);

// ─── PALM CENTRE ─────────────────────────────────────────────────────────────
// Centroid of hand pixels between the finger bases and the wrist.

const palmTop = Math.round(H * 0.42);
const palmBottom = wrist.y;
let sx = 0;
let sy = 0;
let n = 0;
for (let y = palmTop; y <= palmBottom; y += 1) {
  for (let x = 0; x < W; x += 1) {
    if (!isHand(x, y)) continue;
    sx += x;
    sy += y;
    n += 1;
  }
}
console.log(
  `\npalm centroid (y ${pct(palmTop, H)}%–${pct(palmBottom, H)}%): ` +
    `x ${pct(sx / n, W)}%  y ${pct(sy / n, H)}%`,
);

// ─── LEFT / RIGHT EDGES AT KEY HEIGHTS ───────────────────────────────────────
// Used to place the signs that run along the outside of the hand (P, Q) and
// across it (X, Y).

console.log("\nsilhouette edges at sample heights:");
for (const frac of [0.20, 0.30, 0.36, 0.42, 0.48, 0.55, 0.62, 0.68, 0.72, 0.76]) {
  const y = Math.round(H * frac);
  const row = rows.find((r) => r.y === y);
  if (!row) continue;
  console.log(
    `  y ${(frac * 100).toFixed(0)}%  left ${pct(row.left, W)}%  right ${pct(row.right, W)}%  ` +
      `centre ${pct((row.left + row.right) / 2, W)}%`,
  );
}
