import { sizes } from "../ui/theme.ts";

/** Sizes the transcript's bubbles, photos, timestamps and muted lines share. */
export const transcript = {
  bubbleBlock: 10,
  photo: 180,
  timestamp: 36,
  pendingOpacity: 0.6,
  line: 28,
} as const;

const LINE_SLOP = (sizes.target - transcript.line) / 2;

/** Grows a muted transcript line's touch area to the 44pt target. */
export const lineHitSlop = { top: LINE_SLOP, bottom: LINE_SLOP } as const;
