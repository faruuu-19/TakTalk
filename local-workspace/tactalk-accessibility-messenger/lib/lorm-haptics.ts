import * as Haptics from "expo-haptics";

import type { ApiSettings } from "@/lib/tactalk-api";
import { textToLormSequence, type VibrationSignal } from "@/lib/tactalk-demo";

// The single place a Lorm sign becomes something felt. Both the live playback
// queue and the replay screen go through here — when they each had their own
// copy, the replay screen played J, W and R as one flat buzz, making them
// indistinguishable from I, V and an ordinary tap.

export type HapticPlaybackSettings = {
  playbackSpeed: ApiSettings["playback_speed"];
  vibrationIntensity: ApiSettings["vibration_intensity"];
};

export const DEFAULT_HAPTIC_SETTINGS: HapticPlaybackSettings = {
  playbackSpeed: 1,
  vibrationIntensity: "medium",
};

export function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function intensityToHapticStyle(
  signalIntensity: VibrationSignal["intensity"],
  vibrationIntensity: ApiSettings["vibration_intensity"],
) {
  if (signalIntensity === "strong" || vibrationIntensity === "high") {
    return Haptics.ImpactFeedbackStyle.Heavy;
  }
  if (signalIntensity === "soft") {
    return Haptics.ImpactFeedbackStyle.Light;
  }
  return Haptics.ImpactFeedbackStyle.Medium;
}

export function durationWithSpeed(durationMs: number, speed: number) {
  const safeSpeed = speed <= 0 ? 1 : speed;
  return Math.max(60, Math.round(durationMs / safeSpeed));
}

/** Plays one signal to completion, including the gap that follows it. */
export async function playVibrationSignal(
  signal: VibrationSignal,
  settings: HapticPlaybackSettings = DEFAULT_HAPTIC_SETTINGS,
) {
  const { playbackSpeed, vibrationIntensity } = settings;

  if (signal.type === "pause") {
    await delay(durationWithSpeed(signal.durationMs, playbackSpeed));
    return;
  }

  if (signal.type === "urgent") {
    for (let index = 0; index < 3; index += 1) {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      await delay(120);
    }
    await delay(durationWithSpeed(signal.durationMs, playbackSpeed));
    return;
  }

  // A double tap (J, W) and a drum roll (R) are several pulses, not one.
  // Collapsing them into a single buzz would make J indistinguishable from I
  // and W from V at the skin, which is the whole point of the distinction.
  const style = intensityToHapticStyle(signal.intensity, vibrationIntensity);
  const pulses = Math.max(1, signal.pulses ?? 1);
  const gapMs = signal.type === "drum" ? 70 : 110;

  for (let pulse = 0; pulse < pulses; pulse += 1) {
    await Haptics.impactAsync(style);
    if (pulse < pulses - 1) {
      await delay(durationWithSpeed(gapMs, playbackSpeed));
    }
  }
  await delay(durationWithSpeed(signal.durationMs, playbackSpeed));
}

/** Plays a short semantic UI cue through the same Lorm alphabet as messages. */
export async function playLormTextCue(
  text: string,
  settings: HapticPlaybackSettings = DEFAULT_HAPTIC_SETTINGS,
  urgent = false,
) {
  const sequence = textToLormSequence(text, urgent);

  for (const signal of sequence) {
    await playVibrationSignal(signal, settings);
  }
}
