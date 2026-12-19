/** The props `Text` takes on the web and in React Native. */
export interface TextOptions {
  /** The type scale's step, which sets size, line height and letter spacing. Defaults to `base`. */
  readonly size?: "xs" | "sm" | "base" | "lg" | "xl" | "2xl" | "3xl";
  /** The colour, by how important the text is or the state it reports. Defaults to `primary`. */
  readonly tone?: "primary" | "secondary" | "tertiary" | "info" | "success" | "warning" | "danger";
  /** The font weight. Defaults to `regular`. */
  readonly weight?: "regular" | "medium" | "semibold";
  /** Gives every digit the same width, so numbers that change don't shift. */
  readonly tabular?: boolean;
}
