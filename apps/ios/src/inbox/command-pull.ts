import type { NativeScrollEvent } from "react-native";

export const COMMAND_REVEAL = 52;
const FOLLOW = 40;
const ARM = 64;
const DISARM = 54;
const FADE_FROM = 10;
const FADE_TO = 34;

/** Measure the bounce beyond rest, excluding UIKit's automatic inset. */
export function commandPullDistance(
  { contentOffset, contentInset }: Pick<NativeScrollEvent, "contentOffset" | "contentInset">,
  adjustedTopInset = 0,
): number {
  "worklet";
  const topInset = contentInset.top > 0 ? contentInset.top : adjustedTopInset;
  return Math.max(0, -(contentOffset.y + topInset));
}

/** Follow the first 40pt exactly, then ease into the stop as the pull arms. */
export function commandPullFeedback(distance: number, armed: boolean) {
  "worklet";
  const pulled = Math.max(0, distance);
  const remaining = Math.max(0, (ARM - pulled) / (ARM - FOLLOW));
  return {
    travel: pulled <= FOLLOW ? pulled : COMMAND_REVEAL - (COMMAND_REVEAL - FOLLOW) * remaining ** 2,
    opacity: Math.min(1, Math.max(0, (pulled - FADE_FROM) / (FADE_TO - FADE_FROM))),
    armed: pulled >= (armed ? DISARM : ARM),
  };
}
