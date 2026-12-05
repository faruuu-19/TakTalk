/* eslint-disable no-console */
// =============================================================================
// LORM OVERLAY PREVIEW
// =============================================================================
// Run with:  npm run preview:lorm  [outputPath]
//
// Renders the hand image, cropped exactly as the app crops it, with every Lorm
// sign drawn on top — taps as dots, strokes as arrows, S as a circle, and the
// multi-contact signs as clusters. Writes a PNG you can open and check against
// the reference chart.
//
// This exists so the mapping can be reviewed by looking at it, rather than by
// reading coordinates and hoping. It also reports any sign whose anchor misses
// the hand silhouette entirely.
// =============================================================================

import fs from "node:fs";
import path from "node:path";

import { PNG } from "pngjs";

import {
  ALL_GESTURES,
  HAND_CROP,
  LORM_MULTI,
  LORM_REGIONS,
  LORM_STROKES,
  LORM_TAPS,
  letterColor,
  type PointPct,
} from "@/lib/lorm-map";

const SRC = path.join(process.cwd(), "assets", "images", "hand.png");
const OUT = process.argv[2] ?? path.join(process.cwd(), "lorm-overlay-preview.png");

const src = PNG.sync.read(fs.readFileSync(SRC));

// ─── CROP ────────────────────────────────────────────────────────────────────

const cx0 = Math.round((HAND_CROP.x0 / 100) * src.width);
const cy0 = Math.round((HAND_CROP.y0 / 100) * src.height);
const cw = Math.round(((HAND_CROP.x1 - HAND_CROP.x0) / 100) * src.width);
const ch = Math.round(((HAND_CROP.y1 - HAND_CROP.y0) / 100) * src.height);

const out = new PNG({ width: cw, height: ch });
for (let y = 0; y < ch; y += 1) {
  for (let x = 0; x < cw; x += 1) {
    const s = (src.width * (y + cy0) + (x + cx0)) << 2;
    const d = (cw * y + x) << 2;
    out.data[d] = src.data[s]!;
    out.data[d + 1] = src.data[s + 1]!;
    out.data[d + 2] = src.data[s + 2]!;
    out.data[d + 3] = 255;
  }
}

/** Full-image percentage → pixel in the cropped output. */
function toPx(p: PointPct) {
  return {
    x: (p.x / 100) * src.width - cx0,
    y: (p.y / 100) * src.height - cy0,
  };
}

// ─── DRAWING ─────────────────────────────────────────────────────────────────

type RGB = [number, number, number];

function px(x: number, y: number, c: RGB, alpha = 1) {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= cw || yi >= ch) return;
  const i = (cw * yi + xi) << 2;
  out.data[i] = Math.round(out.data[i]! * (1 - alpha) + c[0] * alpha);
  out.data[i + 1] = Math.round(out.data[i + 1]! * (1 - alpha) + c[1] * alpha);
  out.data[i + 2] = Math.round(out.data[i + 2]! * (1 - alpha) + c[2] * alpha);
}

function disc(x: number, y: number, r: number, c: RGB) {
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) {
      if (dx * dx + dy * dy <= r * r) px(x + dx, y + dy, c);
    }
  }
}

function ring(x: number, y: number, r: number, c: RGB, thickness = 3) {
  for (let a = 0; a < 360; a += 0.25) {
    const rad = (a * Math.PI) / 180;
    for (let t = 0; t < thickness; t += 1) {
      px(x + Math.cos(rad) * (r + t), y + Math.sin(rad) * (r + t), c);
    }
  }
}

function line(x0: number, y0: number, x1: number, y1: number, c: RGB, w = 3) {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    disc(x, y, w / 2, c);
  }
}

function arrow(x0: number, y0: number, x1: number, y1: number, c: RGB) {
  line(x0, y0, x1, y1, c, 4);
  const a = Math.atan2(y1 - y0, x1 - x0);
  const size = 16;
  line(x1, y1, x1 - size * Math.cos(a - Math.PI / 6), y1 - size * Math.sin(a - Math.PI / 6), c, 4);
  line(x1, y1, x1 - size * Math.cos(a + Math.PI / 6), y1 - size * Math.sin(a + Math.PI / 6), c, 4);
}

// ─── 5×7 BITMAP FONT ─────────────────────────────────────────────────────────

const FONT: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
};

/** Draws a letter centred on (x, y), white on a black plate for legibility. */
function glyph(letter: string, x: number, y: number, scale = 4, plate: RGB = [0, 0, 0]) {
  const rows = FONT[letter];
  if (!rows) return;
  const w = 5 * scale;
  const h = 7 * scale;
  const left = Math.round(x - w / 2);
  const top = Math.round(y - h / 2);

  for (let dy = -scale; dy < h + scale; dy += 1) {
    for (let dx = -scale; dx < w + scale; dx += 1) {
      px(left + dx, top + dy, plate, 0.94);
    }
  }
  rows.forEach((row, ry) => {
    row.split("").forEach((bit, rx) => {
      if (bit !== "1") return;
      for (let sy = 0; sy < scale; sy += 1) {
        for (let sx = 0; sx < scale; sx += 1) {
          px(left + rx * scale + sx, top + ry * scale + sy, [255, 255, 255]);
        }
      }
    });
  });
}

// ─── RENDER THE SIGNS ────────────────────────────────────────────────────────

const TAP_C: RGB = [17, 24, 39];

/** "#RRGGBB" from the shared per-letter palette → RGB triple. */
function colourOf(letter: string): RGB {
  const hex = letterColor(letter).replace("#", "");
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

for (const s of LORM_STROKES) {
  const a = toPx(s.start);
  const b = toPx(s.end);
  arrow(a.x, a.y, b.x, b.y, colourOf(s.letter));
}

for (const r of LORM_REGIONS) {
  const c = toPx(r.center);
  ring(c.x, c.y, (r.radiusPct / 100) * src.width, colourOf(r.letter), 3);
}

for (const m of LORM_MULTI) {
  const pts = m.points.map(toPx);
  const c = colourOf(m.letter);
  if (m.mode === "drum") {
    for (let i = 1; i < pts.length; i += 1) {
      line(
        pts[i - 1]!.x, pts[i - 1]!.y + (i % 2 === 0 ? -9 : 9),
        pts[i]!.x, pts[i]!.y + (i % 2 === 0 ? 9 : -9),
        c, 3,
      );
    }
  } else {
    if (pts.length === 2) line(pts[0]!.x, pts[0]!.y, pts[1]!.x, pts[1]!.y, c, 2);
    for (const p of pts) disc(p.x, p.y, 7, c);
  }
}

for (const t of LORM_TAPS) {
  const p = toPx(t.point);
  if (t.repeat === 2) {
    disc(p.x - 11, p.y - 15, 5, TAP_C);
    disc(p.x + 11, p.y - 15, 5, TAP_C);
  } else {
    disc(p.x, p.y, 8, TAP_C);
  }
}

// Badges last, so nothing can be drawn over a label.
for (const g of ALL_GESTURES) {
  const l = toPx(g.label);
  glyph(g.letter, l.x, l.y, 4, colourOf(g.letter));
}

fs.writeFileSync(OUT, PNG.sync.write(out));
console.log(`wrote ${OUT}  (${cw} × ${ch})`);

// ─── SANITY: IS EVERY ANCHOR ACTUALLY ON THE HAND? ───────────────────────────

function isHand(pctX: number, pctY: number): boolean {
  const x = Math.round((pctX / 100) * src.width);
  const y = Math.round((pctY / 100) * src.height);
  if (x < 0 || y < 0 || x >= src.width || y >= src.height) return false;
  const i = (src.width * y + x) << 2;
  const r = src.data[i]!;
  const g = src.data[i + 1]!;
  const b = src.data[i + 2]!;
  return r - b > 12 && (r + g + b) / 3 > 60 && (r + g + b) / 3 < 249;
}

console.log("\nanchors that miss the hand silhouette:");
let misses = 0;
for (const g of ALL_GESTURES) {
  const pts: Array<[string, PointPct]> =
    g.kind === "tap" ? [["point", g.point]]
    : g.kind === "stroke" ? [["start", g.start], ["end", g.end]]
    : g.kind === "region" ? [["center", g.center]]
    : g.points.map((p, i) => [`p${i}`, p] as [string, PointPct]);
  for (const [name, p] of pts) {
    if (!isHand(p.x, p.y)) {
      misses += 1;
      console.log(`  ${g.letter} ${name} at (${p.x}, ${p.y})`);
    }
  }
}
if (misses === 0) console.log("  none — every gesture anchor lands on the hand");
