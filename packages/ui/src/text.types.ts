export interface TextOptions {
  /** Defaults to `base`. */
  readonly size?: "xs" | "sm" | "base" | "lg" | "xl" | "2xl" | "3xl";
  /** Defaults to `primary`. */
  readonly tone?: "primary" | "secondary" | "tertiary" | "info" | "success" | "warning" | "danger";
  /** Defaults to `regular`. */
  readonly weight?: "regular" | "medium" | "semibold";
  readonly tabular?: boolean;
}
