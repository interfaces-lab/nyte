/** A `Spinner`'s width and height, from 12px (`xs`) to 32px (`2xl`). */
export type SpinnerSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";

/** The props `Spinner` takes on the web and in React Native. */
export interface SpinnerOptions {
  /** The width and height. Defaults to `md`, 16px. */
  readonly size?: SpinnerSize;
  /** Names the work for screen readers, such as "Thinking", and makes the Spinner a status. */
  readonly label?: string;
}
