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
  /** How much the button stands out. Defaults to `ghost`. */
  readonly variant?: ButtonVariant;
  /** The button's height. Defaults to `md`. */
  readonly size?: ButtonSize;
  /** The intent colour. Defaults to `neutral`. */
  readonly tone?: ButtonTone;
  /** Shows a spinner in place of the label and blocks presses while an action runs. */
  readonly loading?: boolean;
  /** Blocks presses and dims the button. */
  readonly disabled?: boolean;
}
