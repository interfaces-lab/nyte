/** A `Spinner`'s width and height, from 12px (`xs`) to 32px (`2xl`). */
export type SpinnerSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";

/** The props `Spinner` takes on the web and in React Native. */
export interface SpinnerOptions {
  readonly size?: SpinnerSize;
  readonly label?: string;
}
