import { performance } from "node:perf_hooks";

import {
  ALL_GESTURES,
  LORM_REGIONS,
  LORM_STROKES,
  LORM_TAPS,
} from "../tactalk-accessibility-messenger/lib/lorm-map";
import {
  computeFrame,
  findStroke,
  findTapZone,
  matchesPalmCircle,
  pointToPx,
} from "../tactalk-accessibility-messenger/lib/lorm-recognizer";
import {
  buildPlaybackText,
  isUrgentMessage,
  normalizeText,
  shortenForLorm,
  textToLormSequence,
} from "../tactalk-accessibility-messenger/lib/tactalk-demo";

const ITERATIONS = Number(process.env.ITERATIONS ?? 100_000);
const frame = computeFrame(390, 560);

function run(name: string, fn: () => number) {
  const start = performance.now();
  const units = fn();
  const totalMs = performance.now() - start;
  return {
    name,
    iterations: ITERATIONS,
    totalMs: Number(totalMs.toFixed(2)),
    avgMs: Number((totalMs / ITERATIONS).toFixed(6)),
    opsPerSec: Math.round(ITERATIONS / (totalMs / 1000)),
    units,
  };
}

const samples = [
  "Beta, come downstairs.",
  "Your ride is here.",
  "Call me at 5:30.",
  "I am outside class.",
  "Room 205?",
  "Are you okay?",
  "hello mama",
  "urgent help call me now",
];

const tap = run("tap recognition", () => {
  let hits = 0;
  for (let index = 0; index < ITERATIONS; index += 1) {
    const gesture = LORM_TAPS[index % LORM_TAPS.length]!;
    if (findTapZone(pointToPx(gesture.point, frame), frame)) hits += 1;
  }
  return hits;
});

const stroke = run("stroke recognition", () => {
  let hits = 0;
  for (let index = 0; index < ITERATIONS; index += 1) {
    const gesture = LORM_STROKES[index % LORM_STROKES.length]!;
    if (findStroke(pointToPx(gesture.start, frame), pointToPx(gesture.end, frame), frame)) {
      hits += 1;
    }
  }
  return hits;
});

const circle = run("palm circle recognition", () => {
  const region = LORM_REGIONS[0]!;
  const center = pointToPx(region.center, frame);
  const points = Array.from({ length: 24 }, (_, index) => {
    const angle = (Math.PI * 2 * index) / 24;
    return {
      x: center.x + Math.cos(angle) * 30,
      y: center.y + Math.sin(angle) * 30,
    };
  });

  let hits = 0;
  for (let index = 0; index < ITERATIONS; index += 1) {
    if (matchesPalmCircle(points, frame)) hits += 1;
  }
  return hits;
});

const textPipeline = run("text to tactile sequence", () => {
  let signals = 0;
  for (let index = 0; index < ITERATIONS; index += 1) {
    const input = samples[index % samples.length]!;
    const normalized = normalizeText(input);
    const shortened = shortenForLorm(normalized);
    const urgent = isUrgentMessage(normalized);
    const playbackText = buildPlaybackText(
      "Mama",
      shortened.text || normalized,
      urgent,
      shortened.truncated,
    );
    signals += textToLormSequence(playbackText, urgent).length;
  }
  return signals;
});

console.log(JSON.stringify({
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
  },
  model: {
    gestures: ALL_GESTURES.length,
    taps: LORM_TAPS.length,
    strokes: LORM_STROKES.length,
    regions: LORM_REGIONS.length,
  },
  results: [tap, stroke, circle, textPipeline],
}, null, 2));
