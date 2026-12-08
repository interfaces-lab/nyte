export const GLYPHS = {
  prompt: "❯",
  steer: "↑",
  queue: "↓",
  bullet: "●",
  check: "✓",
  cross: "✗",
  diamond: "◆",
  rule: "─",
  separator: "│",
  frameBottomLeft: "╰",
  frameBottomRight: "╯",
  ellipsis: "…",
} as const;

export const SPINNER_FRAMES = ["⠀⠰", "⠀⡷", "⢸⡷", "⢾⡷", "⢾⡇", "⢾⠀", "⠆⠀"] as const;

export const SPINNER_INTERVAL_MS = 130;

export const ACTIVITY_THINKING_LABEL = " Thinking…";

export const ACTIVITY_THOUGHT_LABEL = " Thought";

export const ACTIVITY_WORKED_LABEL = "Worked";

export const ACTIVITY_WAITING_LABEL = " Waiting for your answer";

export const PLANNING_LABEL = "Planning next moves";

export const MIN_REPORTED_DURATION_MS = 50;

export const RESULT_PREVIEW_LINES = 3;

export const RESULT_TAIL_LINES = 3;

export const RESULT_TAIL_ONLY_LINES = 6;

export const TOOL_INLINE_PREVIEW_LENGTH = 96;

export const EXPAND_KEY = "ctrl+o";
