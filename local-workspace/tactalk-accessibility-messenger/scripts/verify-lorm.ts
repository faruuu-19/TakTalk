/* eslint-disable no-console */
// =============================================================================
// LORM ALPHABET & RECOGNIZER VERIFICATION
// =============================================================================
// Run with:  npm run verify:lorm
//
// Checks two things the app's correctness rests on:
//   1. The authored alphabet covers A–Z exactly once and its landmarks are far
//      enough apart to be told apart.
//   2. The recognizer actually returns each letter when a user draws it — not
//      only when drawn perfectly, but when drawn sloppily: offset taps, strokes
//      released early, strokes started off-target, wobbly circles.
//
// This exists because the recognizer is the accuracy-critical part of a
// communication aid, and a silent mis-recognition here becomes a wrong word in
// somebody's conversation.
// =============================================================================

import {
  ALL_GESTURES,
  HAND_CROP,
  LORM_MULTI,
  LORM_REGIONS,
  LORM_STROKES,
  LORM_TAPS,
  TAP_HIT_RADIUS_PCT,
  findTapLetter,
  type PointPct,
} from "@/lib/lorm-map";
import {
  computeFrame,
  dist,
  drumArea,
  findMulti,
  findStroke,
  findTapZone,
  matchesPalmCircle,
  pointToPx,
  tapHitR,
  type Px,
  type RenderFrame,
} from "@/lib/lorm-recognizer";
import {
  applyAffine,
  calibrateHandFromContacts,
  canonicalFingerPointList,
  type AffineTransform,
} from "@/lib/hand-calibration";
import {
  gestureToSignal,
  normalizeOutgoingText,
  normalizeText,
  parseOutgoingMessageInput,
  shortenForLorm,
  textToLormSequence,
} from "@/lib/tactalk-demo";

// A realistic phone-sized canvas.
const FRAME: RenderFrame = computeFrame(390, 560);

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n\x1b[1m${title}\x1b[0m`);
}

/** Nudge a point by a fraction of the tap radius, in pixels. */
function nudge(p: Px, dxR: number, dyR: number): Px {
  const r = tapHitR(FRAME);
  return { x: p.x + r * dxR, y: p.y + r * dyR };
}

/** Interpolate along a segment. */
function lerp(a: Px, b: Px, t: number): Px {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// ─── 1. ALPHABET COVERAGE ────────────────────────────────────────────────────

section("Alphabet coverage");

const letters = ALL_GESTURES.map((g) => g.letter);
const expected = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

for (const letter of expected) {
  const found = letters.filter((l) => l === letter);
  check(`letter ${letter} defined exactly once`, found.length === 1, `found ${found.length}`);
}
check(
  "no letters beyond A–Z",
  letters.every((l) => expected.includes(l)),
  letters.filter((l) => !expected.includes(l)).join(","),
);
check("26 signs total", ALL_GESTURES.length === 26, `got ${ALL_GESTURES.length}`);

// ─── 2. LANDMARK SEPARATION ──────────────────────────────────────────────────
// Two different tap letters sitting inside one hit radius would be a coin flip.
// I/J and V/W are the deliberate exceptions: they share a landmark by design
// and are separated by tap count instead.

section("Landmark separation");

const sharedByDesign = new Set(["middle_tip", "thumb_ball"]);

for (let i = 0; i < LORM_TAPS.length; i += 1) {
  for (let j = i + 1; j < LORM_TAPS.length; j += 1) {
    const a = LORM_TAPS[i]!;
    const b = LORM_TAPS[j]!;
    if (a.zoneId === b.zoneId) continue;
    const d = dist(pointToPx(a.point, FRAME), pointToPx(b.point, FRAME));
    check(
      `taps ${a.letter}/${b.letter} are distinguishable`,
      d > tapHitR(FRAME),
      `${d.toFixed(1)}px apart, radius ${tapHitR(FRAME).toFixed(1)}px`,
    );
  }
}

for (const zone of sharedByDesign) {
  const single = LORM_TAPS.find((t) => t.zoneId === zone && !t.repeat);
  const double = LORM_TAPS.find((t) => t.zoneId === zone && t.repeat === 2);
  check(`${zone} has a single-tap letter`, Boolean(single));
  check(`${zone} has a double-tap letter`, Boolean(double));
}

// ─── 3. TAPS ─────────────────────────────────────────────────────────────────

section("Tap recognition");

for (const tap of LORM_TAPS) {
  const target = pointToPx(tap.point, FRAME);
  const repeat = (tap.repeat ?? 1) as 1 | 2;

  // Dead centre.
  const exact = findTapZone(target, FRAME);
  check(
    `${tap.letter}: exact tap hits its zone`,
    exact?.zoneId === tap.zoneId,
    `got ${exact?.zoneId ?? "nothing"}`,
  );
  check(
    `${tap.letter}: zone + repeat resolves to the letter`,
    findTapLetter(tap.zoneId, repeat)?.letter === tap.letter,
  );

  // Sloppy: 60% of the hit radius off, in each diagonal.
  const offsets: Array<[number, number]> = [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]];
  for (const [dx, dy] of offsets) {
    const hit = findTapZone(nudge(target, dx, dy), FRAME);
    check(
      `${tap.letter}: offset tap (${dx},${dy}) still hits`,
      hit?.zoneId === tap.zoneId,
      `got ${hit?.zoneId ?? "nothing"}`,
    );
  }
}

// A touch in dead space should be rejected, not snapped to a letter.
const deadSpace: Px = { x: FRAME.renderW * 0.06, y: FRAME.renderH * 0.06 };
check(
  "empty corner produces no tap",
  findTapZone(deadSpace, FRAME) === null,
  `got ${findTapZone(deadSpace, FRAME)?.zoneId}`,
);

// ─── 4. STROKES ──────────────────────────────────────────────────────────────

section("Stroke recognition");

for (const stroke of LORM_STROKES) {
  const sp = pointToPx(stroke.start, FRAME);
  const ep = pointToPx(stroke.end, FRAME);

  check(
    `${stroke.letter}: drawn exactly`,
    findStroke(sp, ep, FRAME)?.letter === stroke.letter,
    `got ${findStroke(sp, ep, FRAME)?.letter ?? "nothing"}`,
  );

  // Released early, at 75% of the way along — the case the old all-or-nothing
  // matcher rejected outright.
  const early = lerp(sp, ep, 0.75);
  check(
    `${stroke.letter}: finger lifted early (75%)`,
    findStroke(sp, early, FRAME)?.letter === stroke.letter,
    `got ${findStroke(sp, early, FRAME)?.letter ?? "nothing"}`,
  );

  // Started slightly off the landmark and overshot the end.
  const wobblyStart = nudge(sp, 0.4, 0.4);
  const overshoot = lerp(sp, ep, 1.12);
  check(
    `${stroke.letter}: sloppy start and overshoot`,
    findStroke(wobblyStart, overshoot, FRAME)?.letter === stroke.letter,
    `got ${findStroke(wobblyStart, overshoot, FRAME)?.letter ?? "nothing"}`,
  );

  // Drawn backwards should NOT yield the same letter — direction carries
  // meaning in Lorm (T up the thumb vs St down it).
  const reversed = findStroke(ep, sp, FRAME);
  check(
    `${stroke.letter}: reversed draw is not the same letter`,
    reversed?.letter !== stroke.letter,
    `got ${reversed?.letter}`,
  );
}

// A tiny drag is below the stroke threshold and must not become a stroke.
const tinyFrom = pointToPx(LORM_STROKES[0]!.start, FRAME);
check(
  "sub-threshold drag is not a stroke",
  findStroke(tinyFrom, { x: tinyFrom.x, y: tinyFrom.y + 3 }, FRAME) === null,
);

// ─── 5. CIRCLE ON THE PALM (S) ───────────────────────────────────────────────

section("Palm circle (S)");

const region = LORM_REGIONS[0]!;
const centerPx = pointToPx(region.center, FRAME);
const radiusPx = (region.radiusPct / 100) * FRAME.renderW;

function circlePoints(wobble: number): Px[] {
  const pts: Px[] = [];
  for (let i = 0; i <= 24; i += 1) {
    const a = (Math.PI * 2 * i) / 24;
    const r = radiusPx * (1 + wobble * Math.sin(a * 3));
    pts.push({ x: centerPx.x + Math.cos(a) * r, y: centerPx.y + Math.sin(a) * r });
  }
  return pts;
}

check("clean circle reads as S", matchesPalmCircle(circlePoints(0), FRAME)?.letter === "S");
check("wobbly circle reads as S", matchesPalmCircle(circlePoints(0.18), FRAME)?.letter === "S");

// A straight line through the palm is L, not S.
const straightThroughPalm = [
  { x: centerPx.x, y: centerPx.y - radiusPx },
  { x: centerPx.x, y: centerPx.y },
  { x: centerPx.x, y: centerPx.y + radiusPx },
];
check("straight line through palm is not S", matchesPalmCircle(straightThroughPalm, FRAME) === null);

// ─── 6. MULTI-CONTACT (F, K) AND DRUM (R) ────────────────────────────────────

section("Multi-contact signs");

for (const sign of LORM_MULTI.filter((m) => m.mode === "simultaneous")) {
  const contacts = sign.points.map((p) => pointToPx(p, FRAME));

  check(
    `${sign.letter}: all fingers down`,
    findMulti(contacts, FRAME)?.letter === sign.letter,
    `got ${findMulti(contacts, FRAME)?.letter ?? "nothing"}`,
  );

  // Sloppy placement, half a tap radius off each.
  const sloppy = contacts.map((c, i) => nudge(c, i % 2 === 0 ? 0.5 : -0.5, 0.4));
  check(
    `${sign.letter}: sloppy finger placement`,
    findMulti(sloppy, FRAME)?.letter === sign.letter,
    `got ${findMulti(sloppy, FRAME)?.letter ?? "nothing"}`,
  );

  // Fewer contacts than the sign requires must not match it.
  if (sign.minContacts > 2) {
    check(
      `${sign.letter}: too few contacts is rejected`,
      findMulti(contacts.slice(0, sign.minContacts - 1), FRAME)?.letter !== sign.letter,
    );
  }
}

const drum = drumArea(FRAME);
check("drum area is defined", drum !== null);
if (drum) {
  const drumSign = LORM_MULTI.find((m) => m.mode === "drum")!;
  for (const p of drumSign.points) {
    check(
      `R: drum point sits inside the drum area`,
      dist(pointToPx(p, FRAME), drum.center) <= drum.radius,
    );
  }
  // A fingertip is nowhere near the drum area.
  check(
    "R: fingertip is outside the drum area",
    dist(pointToPx(LORM_TAPS.find((t) => t.letter === "E")!.point, FRAME), drum.center) > drum.radius,
  );
}

// ─── 7. NO SIGN SHADOWS ANOTHER ──────────────────────────────────────────────
// Every tap landmark should be recognised as a tap, i.e. it must not sit inside
// the palm-drum area where it would be swallowed by R.

section("Cross-sign interference");

if (drum) {
  for (const tap of LORM_TAPS) {
    const p = pointToPx(tap.point, FRAME);
    check(
      `${tap.letter}: not swallowed by the R drum area`,
      dist(p, drum.center) > drum.radius || findTapZone(p, FRAME)?.zoneId === tap.zoneId,
    );
  }
}

// Each stroke's start must not be so close to a tap landmark that a short press
// there is unrecoverably ambiguous. Reported as info rather than failure where
// the sign types differ, since travel distance separates them.
for (const stroke of LORM_STROKES) {
  const sp = pointToPx(stroke.start, FRAME);
  const zone = findTapZone(sp, FRAME);
  if (zone) {
    console.log(
      `  note: stroke ${stroke.letter} starts on tap zone "${zone.zoneId}" — separated by travel distance`,
    );
  }
}

// ─── 8. PLAYBACK SIGNALS ─────────────────────────────────────────────────────
// Two different letters must not produce an identical tactile signal, or they
// are indistinguishable to the person feeling them.

section("Playback signal distinctness");

for (const gesture of ALL_GESTURES) {
  const signal = gestureToSignal(gesture.letter, gesture);
  check(`${gesture.letter}: signal carries its letter`, signal.letter === gesture.letter);
  check(`${gesture.letter}: signal has a duration`, signal.durationMs > 0);
}

const iSignal = gestureToSignal("I", ALL_GESTURES.find((g) => g.letter === "I")!);
const jSignal = gestureToSignal("J", ALL_GESTURES.find((g) => g.letter === "J")!);
check(
  "I and J feel different (single vs double pulse)",
  (iSignal.pulses ?? 1) !== (jSignal.pulses ?? 1),
  `I=${iSignal.pulses ?? 1}, J=${jSignal.pulses ?? 1}`,
);

const vSignal = gestureToSignal("V", ALL_GESTURES.find((g) => g.letter === "V")!);
const wSignal = gestureToSignal("W", ALL_GESTURES.find((g) => g.letter === "W")!);
check(
  "V and W feel different (single vs double pulse)",
  (vSignal.pulses ?? 1) !== (wSignal.pulses ?? 1),
  `V=${vSignal.pulses ?? 1}, W=${wSignal.pulses ?? 1}`,
);

const rSignal = gestureToSignal("R", ALL_GESTURES.find((g) => g.letter === "R")!);
check("R plays as a drum roll", rSignal.type === "drum" && (rSignal.pulses ?? 0) >= 3);

// Every letter of the alphabet survives a round trip into a vibration sequence.
const alphabetSequence = textToLormSequence("ABCDEFGHIJKLMNOPQRSTUVWXYZ", false);
const encodedLetters = alphabetSequence
  .filter((s) => s.type !== "pause" && s.type !== "urgent")
  .map((s) => s.letter);
check(
  "all 26 letters survive text → tactile encoding",
  encodedLetters.join("") === "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  encodedLetters.join(""),
);

// ─── 9. TEXT PIPELINE ────────────────────────────────────────────────────────

section("Text pipeline");

check(
  'recipient parsing: "call grandmama" is not addressed to Mama',
  parseOutgoingMessageInput("call grandmama") === null,
  JSON.stringify(parseOutgoingMessageInput("call grandmama")),
);
check(
  'recipient parsing: "come home to mama" works',
  parseOutgoingMessageInput("come home to mama")?.contactId === "1",
);
check(
  'recipient parsing: "hello ayesha" works',
  parseOutgoingMessageInput("hello ayesha")?.contactId === "2",
);
check(
  'recipient parsing: message text excludes the name',
  parseOutgoingMessageInput("come home to mama")?.messageText === "come home",
  parseOutgoingMessageInput("come home to mama")?.messageText,
);

check(
  'numbers: "25" reads as "twenty five"',
  normalizeText("room 25").includes("twenty five"),
  normalizeText("room 25"),
);
check(
  'numbers: "205" reads digit by digit',
  normalizeText("room 205").includes("two zero five"),
  normalizeText("room 205"),
);
check(
  'times: "5:30" reads as "five thirty"',
  normalizeText("call me at 5:30").includes("five thirty"),
  normalizeText("call me at 5:30"),
);

check(
  'greeting fix applies mid-sentence: "hi mama"',
  normalizeOutgoingText("hi mama").normalized.startsWith("hello"),
  normalizeOutgoingText("hi mama").normalized,
);

check(
  'meaning-bearing words survive shortening: "come to me now"',
  shortenForLorm(normalizeText("come to me now")).text === "come to me now",
  shortenForLorm(normalizeText("come to me now")).text,
);

const longMessage = normalizeText(
  "please tell him that I will be waiting by the main gate near the library until six",
);
const shortened = shortenForLorm(longMessage);
check("long message is flagged as truncated", shortened.truncated);
check(
  "short message is not flagged as truncated",
  !shortenForLorm(normalizeText("come down")).truncated,
);

// ─── 10. GUIDE OVERLAY LAYOUT ────────────────────────────────────────────────
// The hand shown on screen carries a letter label for every sign. Labels that
// overlap or fall off the image make the alphabet unreadable for sighted
// helpers and for anyone learning the signs.

section("Guide overlay layout");

// A 13px label on a ~390px-wide render is roughly this size in percent space.
const LABEL_W = 4.2;
const LABEL_H = 3.4;

const allLabels: Array<{ letter: string; label: PointPct }> = [
  ...LORM_TAPS.map((t) => ({ letter: t.letter, label: t.label })),
  ...LORM_STROKES.map((s) => ({ letter: s.letter, label: s.label })),
  ...LORM_REGIONS.map((r) => ({ letter: r.letter, label: r.label })),
  ...LORM_MULTI.map((m) => ({ letter: m.letter, label: m.label })),
];

check("every sign carries a label", allLabels.length === 26, `${allLabels.length}`);

// The canvas shows only HAND_CROP of the image, so a label outside that window
// is invisible no matter that it is inside the file.
for (const { letter, label } of allLabels) {
  check(
    `${letter}: label is inside the visible crop`,
    label.x - LABEL_W / 2 >= HAND_CROP.x0 &&
      label.x + LABEL_W / 2 <= HAND_CROP.x1 &&
      label.y - LABEL_H / 2 >= HAND_CROP.y0 &&
      label.y + LABEL_H / 2 <= HAND_CROP.y1,
    `(${label.x}, ${label.y}) vs crop ${HAND_CROP.x0}–${HAND_CROP.x1} × ${HAND_CROP.y0}–${HAND_CROP.y1}`,
  );
}

// Gesture geometry must be inside the window too, not just the labels.
for (const g of ALL_GESTURES) {
  const pts: PointPct[] =
    g.kind === "tap" ? [g.point]
    : g.kind === "stroke" ? [g.start, g.end]
    : g.kind === "region" ? [g.center]
    : g.points;
  for (const p of pts) {
    check(
      `${g.letter}: gesture point is inside the visible crop`,
      p.x >= HAND_CROP.x0 && p.x <= HAND_CROP.x1 &&
        p.y >= HAND_CROP.y0 && p.y <= HAND_CROP.y1,
      `(${p.x}, ${p.y})`,
    );
  }
}

for (let i = 0; i < allLabels.length; i += 1) {
  for (let j = i + 1; j < allLabels.length; j += 1) {
    const a = allLabels[i]!;
    const b = allLabels[j]!;
    check(
      `labels ${a.letter}/${b.letter} do not overlap`,
      Math.abs(a.label.x - b.label.x) >= LABEL_W ||
        Math.abs(a.label.y - b.label.y) >= LABEL_H,
      `(${a.label.x},${a.label.y}) vs (${b.label.x},${b.label.y})`,
    );
  }
}

// A label must also not land on top of another sign's mark — a dot, or the
// arrowhead at the end of a stroke. Checking labels only against other labels
// missed exactly that: L's arrowhead was landing on R's badge.
const marks: Array<{ letter: string; at: PointPct }> = [];
for (const g of ALL_GESTURES) {
  if (g.kind === "tap") marks.push({ letter: g.letter, at: g.point });
  else if (g.kind === "stroke") marks.push({ letter: g.letter, at: g.end });
  else if (g.kind === "multi") for (const p of g.points) marks.push({ letter: g.letter, at: p });
}

for (const { letter, label } of allLabels) {
  for (const mark of marks) {
    if (mark.letter === letter) continue; // a sign may label its own mark
    check(
      `label ${letter} does not sit on ${mark.letter}'s mark`,
      Math.abs(label.x - mark.at.x) >= LABEL_W * 0.8 ||
        Math.abs(label.y - mark.at.y) >= LABEL_H * 0.8,
      `label (${label.x},${label.y}) vs mark (${mark.at.x},${mark.at.y})`,
    );
  }
}

// Tap dots must not be drawn on top of one another either. The double-tap
// letters are exempt: their markers are deliberately offset from the single-tap
// dot at the same landmark.
for (let i = 0; i < LORM_TAPS.length; i += 1) {
  for (let j = i + 1; j < LORM_TAPS.length; j += 1) {
    const a = LORM_TAPS[i]!;
    const b = LORM_TAPS[j]!;
    if (a.zoneId === b.zoneId) continue;
    const d = dist(pointToPx(a.point, FRAME), pointToPx(b.point, FRAME));
    check(`dots ${a.letter}/${b.letter} are visually separate`, d > 14, `${d.toFixed(1)}px`);
  }
}

section("Dynamic hand calibration");

const calibrationTransform: AffineTransform = {
  a: 0.92,
  b: -0.22,
  c: 36,
  d: 0.18,
  e: 1.04,
  f: 42,
};
const canonicalFingers = canonicalFingerPointList(FRAME);
const transformedFingers = canonicalFingers.map((p) => applyAffine(calibrationTransform, p));
const calibrated = calibrateHandFromContacts(transformedFingers, FRAME);

check("five resting contacts produce a calibration", calibrated !== null);
if (calibrated) {
  const roundTripErrors = transformedFingers.map((p, index) =>
    dist(applyAffine(calibrated.inverse, p), canonicalFingers[index]!),
  );
  const roundTripMax = Math.max(...roundTripErrors);
  check(
    "calibrated inverse maps touches back onto the Lorm reference hand",
    roundTripMax < 2,
    `${roundTripMax.toFixed(2)}px max error`,
  );
  check(
    "thumb is assigned from relative geometry",
    dist(calibrated.fingers.thumb, transformedFingers[0]!) < 2,
    `${dist(calibrated.fingers.thumb, transformedFingers[0]!).toFixed(2)}px`,
  );
}

// ─── RESULTS ─────────────────────────────────────────────────────────────────

console.log("");
if (failures.length === 0) {
  console.log(`\x1b[32m✓ all ${passed} checks passed\x1b[0m`);
  process.exit(0);
} else {
  console.log(`\x1b[31m✗ ${failures.length} failed, ${passed} passed\x1b[0m`);
  for (const f of failures) console.log(`  \x1b[31m✗\x1b[0m ${f}`);
  process.exit(1);
}
