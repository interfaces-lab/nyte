/** The props `Text` takes on the web and in React Native. */
export interface TextOptions {
  readonly size?: "xs" | "sm" | "base" | "lg" | "xl" | "2xl" | "3xl";
  readonly tone?: "primary" | "secondary" | "tertiary" | "info" | "success" | "warning" | "danger";
  readonly weight?: "regular" | "medium" | "semibold";
  readonly tabular?: boolean;
}
