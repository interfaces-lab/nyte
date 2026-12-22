export interface BadgeOptions {
  /** Defaults to `neutral`. */
  readonly tone?: "neutral" | "info" | "success" | "warning" | "danger";
  readonly dot?: boolean;
}
