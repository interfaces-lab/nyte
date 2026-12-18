/** How much a `Button` stands out from what's around it. */
export type ButtonVariant = "ghost" | "outline" | "solid" | "link";

/** A `Button`'s height, from 16px (`2xs`) to 36px (`xl`) with a mouse. */
export type ButtonSize = "2xs" | "xs" | "sm" | "md" | "lg" | "xl";

/** The intent colour that tints a `Button`. */
export type ButtonTone = "neutral" | "primary" | "success" | "warning" | "danger";

/**
 * The props `Button` takes everywhere. React Native has no `Button` of its own in NDS, so an app's
 * native button takes these names and values, picking the ones it draws.
 */
export interface ButtonOptions {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly tone?: ButtonTone;
  readonly loading?: boolean;
  readonly disabled?: boolean;
}
