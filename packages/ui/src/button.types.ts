export type ButtonVariant = "ghost" | "outline" | "solid" | "link";

/** A `Button`'s height, from 16px (`2xs`) to 36px (`xl`) with a mouse. */
export type ButtonSize = "2xs" | "xs" | "sm" | "md" | "lg" | "xl";

export type ButtonTone = "neutral" | "primary" | "success" | "warning" | "danger";

export interface ButtonOptions {
  /** Defaults to `ghost`. */
  readonly variant?: ButtonVariant;
  /** Defaults to `md`. */
  readonly size?: ButtonSize;
  /** Defaults to `neutral`. */
  readonly tone?: ButtonTone;
  readonly loading?: boolean;
  readonly disabled?: boolean;
}
