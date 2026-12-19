import { accent, danger, tinted } from "./styles/roles.stylex.ts";
import {
  accentHue,
  blue,
  brown,
  gray,
  green,
  orange,
  pink,
  purple,
  red,
  teal,
  yellow,
} from "./styles/theme.stylex.ts";

export const surfaceTheme = {
  gray: [gray, tinted],
  brown: [brown, tinted],
  orange: [orange, tinted],
  yellow: [yellow, tinted],
  green: [green, tinted],
  blue: [blue, tinted],
  purple: [purple, tinted],
  pink: [pink, tinted],
  red: [red, tinted],
  teal: [teal, tinted],
} as const;

export type Tint = keyof typeof surfaceTheme;

/**
 * The themes for each intent, to pass to `props` before a component's own styles. `primary`
 * follows the app's accent colour, and `danger` also makes secondary text red.
 */
export const intent = {
  primary: [accentHue, accent],
  success: surfaceTheme.green,
  warning: surfaceTheme.yellow,
  danger: [red, danger],
} as const;
