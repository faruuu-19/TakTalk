// =============================================================================
// LORM RECOGNIZER  —  pure geometry, no React and no React Native
// =============================================================================
// Everything here maps raw touch coordinates onto the signs authored in
// lorm-map.ts. It is deliberately free of rendering concerns so the matching
// rules can be exercised directly (see scripts/verify-lorm.ts) instead of only
// through a mounted component.
// =============================================================================

import {
  LORM_MULTI,
  LORM_REGIONS,
  LORM_STROKES,
  LORM_TAPS,
  STROKE_END_RADIUS_MULT,
  STROKE_HIT_RADIUS_PCT,
  STROKE_MAX_ANGLE_RAD,
  STROKE_MIN_TRAVEL_PCT,
  TAP_AMBIGUITY_MARGIN,
  TAP_HIT_RADIUS_PCT,
  TAP_MAX_TRAVEL_PCT,
  TAP_RELAXED_RADIUS_MULT,
  HAND_CROP,
  HAND_CROP_H_FRAC,
  HAND_CROP_W_FRAC,
  HAND_VISIBLE_ASPECT,
  type MultiGesture,
  type PointPct,
  type RegionGesture,
  type StrokeGesture,
} from "@/lib/lorm-map";

export type Px = { x: number; y: number };

export type RenderFrame = {
  /** Where the visible (cropped) hand window sits inside its container. */
  offsetX: number;
  offsetY: number;
  /** Size of the visible window — the coordinate space touches arrive in. */
  renderW: number;
  renderH: number;
  /** Size the *whole* image is drawn at, most of which is clipped away. */
  imageW: number;
  imageH: number;
};

/** Where the cropped hand window sits inside its container, preserving the
 *  crop's aspect ratio (contain logic). */
export function computeFrame(containerW: number, containerH: number): RenderFrame {
  const containerAspect = containerW / containerH;
  let renderW: number;
  let renderH: number;
  if (containerAspect > HAND_VISIBLE_ASPECT) {
    renderH = containerH;
    renderW = renderH * HAND_VISIBLE_ASPECT;
  } else {
    renderW = containerW;
    renderH = renderW / HAND_VISIBLE_ASPECT;
  }
  return {
    offsetX: (containerW - renderW) / 2,
    offsetY: (containerH - renderH) / 2,
    renderW,
    renderH,
    imageW: renderW / HAND_CROP_W_FRAC,
    imageH: renderH / HAND_CROP_H_FRAC,
  };
}

/** Top-left corner of the full image relative to the visible window. Negative,
 *  because the image is larger than the window and hangs off it. */
export function imageOrigin(f: RenderFrame): Px {
  return {
    x: -(HAND_CROP.x0 / 100) * f.imageW,
    y: -(HAND_CROP.y0 / 100) * f.imageH,
  };
}

// ─── COORDINATE HELPERS ──────────────────────────────────────────────────────

/** Full-image percentage → pixel within the visible window. */
export function pct2px(pctX: number, pctY: number, f: RenderFrame): Px {
  return {
    x: ((pctX - HAND_CROP.x0) / 100) * f.imageW,
    y: ((pctY - HAND_CROP.y0) / 100) * f.imageH,
  };
}

export function pointToPx(p: PointPct, f: RenderFrame): Px {
  return pct2px(p.x, p.y, f);
}

/** Container touch coordinate → image-relative pixels, clamped to the image.
 *  Clamping rather than rejecting matters: a stroke that begins a few pixels
 *  off the silhouette is still the stroke the user meant to draw. */
export function touch2img(lx: number, ly: number, f: RenderFrame): Px {
  return {
    x: Math.min(f.renderW, Math.max(0, lx - f.offsetX)),
    y: Math.min(f.renderH, Math.max(0, ly - f.offsetY)),
  };
}

/** How far outside the image a touch landed, in pixels (0 when inside). */
export function outsideBy(lx: number, ly: number, f: RenderFrame): number {
  const x = lx - f.offsetX;
  const y = ly - f.offsetY;
  return Math.max(0, -x, x - f.renderW, -y, y - f.renderH);
}

export function dist(a: Px, b: Px) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function dist2(a: Px, b: Px) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

/** Smallest absolute difference between two angles, accounting for wraparound. */
export function angleDelta(a: number, b: number) {
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

// All tolerances are percentages of the *image*, so they scale with the hand
// rather than with however much of it happens to be visible.

export function tapHitR(f: RenderFrame) {
  return (TAP_HIT_RADIUS_PCT / 100) * f.imageW;
}

export function strokeHitR(f: RenderFrame) {
  return (STROKE_HIT_RADIUS_PCT / 100) * f.imageW;
}

export function tapMaxTravel(f: RenderFrame) {
  return (TAP_MAX_TRAVEL_PCT / 100) * f.imageW;
}

export function strokeMinTravel(f: RenderFrame) {
  return (STROKE_MIN_TRAVEL_PCT / 100) * f.imageH;
}

/** Radius of a region gesture (the S circle), in visible pixels. */
export function regionRadius(radiusPct: number, f: RenderFrame) {
  return (radiusPct / 100) * f.imageW;
}

export function centroid(points: Px[]): Px {
  if (points.length === 0) return { x: 0, y: 0 };
  return points.reduce(
    (acc, p) => ({ x: acc.x + p.x / points.length, y: acc.y + p.y / points.length }),
    { x: 0, y: 0 },
  );
}

// ─── TAP ZONES ───────────────────────────────────────────────────────────────
// I/J share the middle fingertip and V/W share the thumb ball, so hit-testing
// runs against unique *zones*; the letter is chosen afterwards from the tap
// count. Without this the two entries at one landmark shadow each other.

export type TapZone = { zoneId: string; point: PointPct; hasDouble: boolean };

export const TAP_ZONES: TapZone[] = (() => {
  const byZone = new Map<string, TapZone>();
  for (const tap of LORM_TAPS) {
    const existing = byZone.get(tap.zoneId);
    if (existing) {
      existing.hasDouble = existing.hasDouble || tap.repeat === 2;
      continue;
    }
    byZone.set(tap.zoneId, {
      zoneId: tap.zoneId,
      point: tap.point,
      hasDouble: tap.repeat === 2,
    });
  }
  return [...byZone.values()];
})();

/** Nearest tap zone to a touch.
 *
 *  Two-stage: anything inside the primary radius wins outright. Outside it, a
 *  target is still accepted out to TAP_RELAXED_RADIUS_MULT — but only when the
 *  runner-up is at least TAP_AMBIGUITY_MARGIN times further away, so a generous
 *  guess is never made between two plausible letters. Users who cannot see the
 *  target they are aiming for need that slack; they do not need wrong letters. */
export function findTapZone(imgPt: Px, f: RenderFrame): TapZone | null {
  const r = tapHitR(f);
  const ranked = TAP_ZONES.map((zone) => ({
    zone,
    d: dist(imgPt, pointToPx(zone.point, f)),
  })).sort((a, b) => a.d - b.d);

  const closest = ranked[0];
  if (!closest) return null;
  if (closest.d <= r) return closest.zone;

  if (closest.d <= r * TAP_RELAXED_RADIUS_MULT) {
    const runnerUp = ranked[1];
    if (!runnerUp || runnerUp.d >= closest.d * TAP_AMBIGUITY_MARGIN) {
      return closest.zone;
    }
  }
  return null;
}

// ─── REGION (S) ──────────────────────────────────────────────────────────────

export function findRegion(imgPt: Px, f: RenderFrame): RegionGesture | null {
  for (const reg of LORM_REGIONS) {
    const center = pointToPx(reg.center, f);
    const radius = regionRadius(reg.radiusPct, f);
    if (dist2(imgPt, center) <= radius * radius) return reg;
  }
  return null;
}

// ─── MULTI-CONTACT (F, K) AND DRUM (R) ───────────────────────────────────────

export const DRUM_GESTURE = LORM_MULTI.find((m) => m.mode === "drum") ?? null;

/** Centre and radius of the palm area where drumming counts as R. */
export function drumArea(f: RenderFrame): { center: Px; radius: number } | null {
  if (!DRUM_GESTURE) return null;
  const pts = DRUM_GESTURE.points.map((p) => pointToPx(p, f));
  const center = centroid(pts);
  const spread = Math.max(...pts.map((p) => dist(p, center)));
  return { center, radius: spread + tapHitR(f) };
}

/** Match a set of simultaneous contacts (F, K) against the multi-point signs.
 *  Greedy nearest-point assignment: every contact must land on a distinct
 *  authored point of the sign. */
export function findMulti(contacts: Px[], f: RenderFrame): MultiGesture | null {
  if (contacts.length < 2) return null;
  const r = tapHitR(f) * 1.35;

  let best: MultiGesture | null = null;
  let bestScore = Infinity;

  for (const sign of LORM_MULTI) {
    if (sign.mode !== "simultaneous") continue;
    if (contacts.length < sign.minContacts) continue;
    if (contacts.length > sign.points.length) continue;

    const targets = sign.points.map((p) => pointToPx(p, f));
    const claimed = new Set<number>();
    let total = 0;
    let matched = 0;

    for (const contact of contacts) {
      let bestIdx = -1;
      let bestD = r;
      targets.forEach((target, index) => {
        if (claimed.has(index)) return;
        const d = dist(contact, target);
        if (d < bestD) {
          bestD = d;
          bestIdx = index;
        }
      });
      if (bestIdx === -1) break;
      claimed.add(bestIdx);
      total += bestD;
      matched += 1;
    }

    if (matched < contacts.length) continue;
    const score = total / matched;
    if (score < bestScore) {
      bestScore = score;
      best = sign;
    }
  }

  return best;
}

// ─── STROKE ──────────────────────────────────────────────────────────────────

/** Scored stroke match.
 *
 *  The original implementation required an exact direction-enum match AND both
 *  endpoints inside the hit radius, so lifting a finger even slightly early
 *  rejected the stroke outright and emitted nothing. Here each stroke is scored
 *  on start proximity, angle agreement and end proximity, and a stroke that
 *  covers most of its authored axis is accepted even if the finger stopped
 *  short. Best candidate wins; if none qualifies we say so rather than guess. */
export function findStroke(first: Px, last: Px, f: RenderFrame): StrokeGesture | null {
  const travel = dist(first, last);
  if (travel < strokeMinTravel(f)) return null;

  const drawnAngle = Math.atan2(last.y - first.y, last.x - first.x);
  const startR = strokeHitR(f);
  const endR = startR * STROKE_END_RADIUS_MULT;

  let best: StrokeGesture | null = null;
  let bestScore = Infinity;

  for (const stroke of LORM_STROKES) {
    const sp = pointToPx(stroke.start, f);
    const ep = pointToPx(stroke.end, f);

    // Compare against the stroke's true pixel angle rather than its coarse
    // direction enum — the image is not square, so pct-space angles lie.
    const authoredAngle = Math.atan2(ep.y - sp.y, ep.x - sp.x);
    const dAngle = angleDelta(drawnAngle, authoredAngle);
    if (dAngle > STROKE_MAX_ANGLE_RAD) continue;

    const dStart = dist(first, sp);
    if (dStart > startR) continue;

    const dEnd = dist(last, ep);
    const axisLen = dist(sp, ep) || 1;
    // How far along the authored axis the finger actually travelled (0–1+).
    const progress =
      ((last.x - sp.x) * (ep.x - sp.x) + (last.y - sp.y) * (ep.y - sp.y)) /
      (axisLen * axisLen);
    if (dEnd > endR && progress < 0.6) continue;

    const score =
      dStart / startR + Math.min(dEnd / endR, 1) + dAngle / STROKE_MAX_ANGLE_RAD;
    if (score < bestScore) {
      bestScore = score;
      best = stroke;
    }
  }

  return best;
}

/** Whether a traced path reads as the circle on the palm (S). */
export function matchesPalmCircle(points: Px[], f: RenderFrame): RegionGesture | null {
  if (points.length < 4) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;

  const region = findRegion(first, f) ?? findRegion(last, f);
  if (!region) return null;

  let pathLen = 0;
  for (let i = 1; i < points.length; i += 1) {
    pathLen += dist(points[i]!, points[i - 1]!);
  }
  const displacement = dist(first, last);
  const curvature = pathLen / Math.max(displacement, 1);
  if (curvature <= 1.25 || pathLen <= 40) return null;

  const center = pointToPx(region.center, f);
  const radius = regionRadius(region.radiusPct, f) * 1.5; // generous
  const insideRatio =
    points.filter((p) => dist2(p, center) <= radius * radius).length / points.length;
  return insideRatio >= 0.55 ? region : null;
}
