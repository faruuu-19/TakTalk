import { HAND_LANDMARKS, type PointPct } from "@/lib/lorm-map";
import { dist, pointToPx, type Px, type RenderFrame } from "@/lib/lorm-recognizer";

export type FingerName = "thumb" | "index" | "middle" | "ring" | "little";

export type AffineTransform = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

export type FingerAssignment = Record<FingerName, Px>;

export type HandCalibration = {
  fingers: FingerAssignment;
  transform: AffineTransform;
  inverse: AffineTransform;
  detectedPoints: Px[];
  quality: number;
};

const FINGER_ORDER: FingerName[] = ["thumb", "index", "middle", "ring", "little"];

const CALIBRATION_LANDMARKS: Record<FingerName, PointPct> = {
  thumb: HAND_LANDMARKS.thumbTip,
  index: HAND_LANDMARKS.indexTip,
  middle: HAND_LANDMARKS.middleTip,
  ring: HAND_LANDMARKS.ringTip,
  little: HAND_LANDMARKS.littleTip,
};

export function applyAffine(t: AffineTransform, p: Px): Px {
  return {
    x: t.a * p.x + t.b * p.y + t.c,
    y: t.d * p.x + t.e * p.y + t.f,
  };
}

export function identityTransform(): AffineTransform {
  return { a: 1, b: 0, c: 0, d: 0, e: 1, f: 0 };
}

export function invertAffine(t: AffineTransform): AffineTransform | null {
  const det = t.a * t.e - t.b * t.d;
  if (Math.abs(det) < 1e-6) return null;

  return {
    a: t.e / det,
    b: -t.b / det,
    c: (t.b * t.f - t.e * t.c) / det,
    d: -t.d / det,
    e: t.a / det,
    f: (t.d * t.c - t.a * t.f) / det,
  };
}

export function canonicalFingerPoints(frame: RenderFrame): FingerAssignment {
  return {
    thumb: pointToPx(CALIBRATION_LANDMARKS.thumb, frame),
    index: pointToPx(CALIBRATION_LANDMARKS.index, frame),
    middle: pointToPx(CALIBRATION_LANDMARKS.middle, frame),
    ring: pointToPx(CALIBRATION_LANDMARKS.ring, frame),
    little: pointToPx(CALIBRATION_LANDMARKS.little, frame),
  };
}

export function canonicalFingerPointList(frame: RenderFrame): Px[] {
  const points = canonicalFingerPoints(frame);
  return FINGER_ORDER.map((finger) => points[finger]);
}

function solve3(matrix: number[][], rhs: number[]): [number, number, number] | null {
  const a = matrix.map((row, index) => [...row, rhs[index] ?? 0]);

  for (let col = 0; col < 3; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 3; row += 1) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-6) return null;
    if (pivot !== col) [a[pivot], a[col]] = [a[col]!, a[pivot]!];

    const divisor = a[col]![col]!;
    for (let j = col; j < 4; j += 1) a[col]![j] = a[col]![j]! / divisor;

    for (let row = 0; row < 3; row += 1) {
      if (row === col) continue;
      const factor = a[row]![col]!;
      for (let j = col; j < 4; j += 1) {
        a[row]![j] = a[row]![j]! - factor * a[col]![j]!;
      }
    }
  }

  return [a[0]![3]!, a[1]![3]!, a[2]![3]!];
}

function fitAffine(from: Px[], to: Px[]): AffineTransform | null {
  if (from.length !== to.length || from.length < 3) return null;

  const normal = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const rhsX = [0, 0, 0];
  const rhsY = [0, 0, 0];

  from.forEach((p, index) => {
    const row = [p.x, p.y, 1];
    for (let r = 0; r < 3; r += 1) {
      rhsX[r] += row[r]! * to[index]!.x;
      rhsY[r] += row[r]! * to[index]!.y;
      for (let c = 0; c < 3; c += 1) normal[r]![c] += row[r]! * row[c]!;
    }
  });

  const x = solve3(normal, rhsX);
  const y = solve3(normal, rhsY);
  if (!x || !y) return null;

  return { a: x[0], b: x[1], c: x[2], d: y[0], e: y[1], f: y[2] };
}

function combinations<T>(items: T[], size: number): T[][] {
  const results: T[][] = [];
  const pick = (start: number, chosen: T[]) => {
    if (chosen.length === size) {
      results.push([...chosen]);
      return;
    }
    for (let i = start; i <= items.length - (size - chosen.length); i += 1) {
      chosen.push(items[i]!);
      pick(i + 1, chosen);
      chosen.pop();
    }
  };
  pick(0, []);
  return results;
}

function maxPairDistance(points: Px[]): number {
  let max = 1;
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      max = Math.max(max, dist(points[i]!, points[j]!));
    }
  }
  return max;
}

function fingerRowAxis(points: Px[]) {
  const center = {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  };
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { center, axis: { x: Math.cos(angle), y: Math.sin(angle) } };
}

function scoreAssignment(points: Px[]): { fingers: FingerAssignment; score: number } | null {
  if (points.length !== 5) return null;
  const scale = maxPairDistance(points);
  let best: { fingers: FingerAssignment; score: number } | null = null;

  for (let thumbIndex = 0; thumbIndex < points.length; thumbIndex += 1) {
    const thumb = points[thumbIndex]!;
    const row = points.filter((_, index) => index !== thumbIndex);
    const { center, axis } = fingerRowAxis(row);

    const projected = row
      .map((p) => ({
        p,
        projection: (p.x - center.x) * axis.x + (p.y - center.y) * axis.y,
      }))
      .sort((a, b) => a.projection - b.projection);

    const start = projected[0]!.p;
    const end = projected[projected.length - 1]!.p;
    const ordered =
      dist(thumb, end) < dist(thumb, start)
        ? projected.reverse().map((entry) => entry.p)
        : projected.map((entry) => entry.p);

    const residual =
      row.reduce((sum, p) => {
        const dx = p.x - center.x;
        const dy = p.y - center.y;
        const along = dx * axis.x + dy * axis.y;
        const nearest = { x: center.x + axis.x * along, y: center.y + axis.y * along };
        return sum + dist(p, nearest) ** 2;
      }, 0) / row.length;

    const thumbDx = thumb.x - center.x;
    const thumbDy = thumb.y - center.y;
    const thumbAlong = thumbDx * axis.x + thumbDy * axis.y;
    const thumbNearest = { x: center.x + axis.x * thumbAlong, y: center.y + axis.y * thumbAlong };
    const thumbSeparation = dist(thumb, thumbNearest);
    const separationPenalty = thumbSeparation < scale * 0.18 ? 0.75 : 0;
    const indexSidePenalty = dist(thumb, ordered[0]!) > dist(thumb, ordered[3]!) ? 0.5 : 0;
    const score = residual / (scale * scale) + separationPenalty + indexSidePenalty;

    const fingers: FingerAssignment = {
      thumb,
      index: ordered[0]!,
      middle: ordered[1]!,
      ring: ordered[2]!,
      little: ordered[3]!,
    };

    if (!best || score < best.score) best = { fingers, score };
  }

  return best;
}

export function calibrateHandFromContacts(points: Px[], frame: RenderFrame): HandCalibration | null {
  const unique = points.filter((point, index) => {
    return points.findIndex((other) => dist(point, other) < 8) === index;
  });
  if (unique.length < 5) return null;

  const candidates = combinations(unique.slice(0, 10), 5);
  let best: { fingers: FingerAssignment; score: number } | null = null;
  for (const candidate of candidates) {
    const scored = scoreAssignment(candidate);
    if (!scored) continue;
    if (!best || scored.score < best.score) best = scored;
  }
  if (!best) return null;

  const canonical = canonicalFingerPointList(frame);
  const actual = FINGER_ORDER.map((finger) => best!.fingers[finger]);
  const transform = fitAffine(canonical, actual);
  if (!transform) return null;
  const inverse = invertAffine(transform);
  if (!inverse) return null;

  return {
    fingers: best.fingers,
    transform,
    inverse,
    detectedPoints: unique,
    quality: best.score,
  };
}
