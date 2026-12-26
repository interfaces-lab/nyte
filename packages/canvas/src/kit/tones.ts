import { intent, surfaceTheme } from "@nyte-ai/ui/surface-theme";

/** The themes for the tones the canvas skill offers, to pass to `props` before a part's own styles. */
export const TONES = {
  neutral: null,
  info: surfaceTheme.blue,
  success: intent.success,
  warning: intent.warning,
  danger: intent.danger,
} as const;

export type Tone = keyof typeof TONES;
