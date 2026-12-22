import { sizes, space } from "../ui/theme.ts";

export const transcript = {
  bubbleBlock: space.control,
  photo: 180,
  timestamp: 36,
  pendingOpacity: 0.6,
  line: 28,
} as const;

const LINE_SLOP = (sizes.target - transcript.line) / 2;

export const lineHitSlop = { top: LINE_SLOP, bottom: LINE_SLOP } as const;
