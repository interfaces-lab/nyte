/** A `Spinner`'s width and height, from 12px (`xs`) to 32px (`2xl`). */
export type SpinnerSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";

export interface SpinnerOptions {
  /** Defaults to `md`, 16px. */
  readonly size?: SpinnerSize;
  readonly label?: string;
}
