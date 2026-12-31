export type ButtonVariant = "ghost" | "outline" | "solid" | "link";

/** A `Button`'s height, from 16px (`2xs`) to 32px (`lg`) with a mouse. */
export type ButtonSize = "2xs" | "xs" | "sm" | "md" | "lg";

export type ButtonTone = "neutral" | "primary" | "success" | "warning" | "danger";

export interface ButtonOptions {
  /** Defaults to `ghost`. */
  readonly variant?: ButtonVariant;
  /** Defaults to the size of the enclosing `ControlScope`, else `md`. */
  readonly size?: ButtonSize;
  /** Defaults to `neutral`. */
  readonly tone?: ButtonTone;
  readonly loading?: boolean;
  readonly disabled?: boolean;
}
