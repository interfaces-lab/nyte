/** The props `Badge` takes on the web and in React Native. */
export interface BadgeOptions {
  /** The colour, chosen by what the status means. Defaults to `neutral`. */
  readonly tone?: "neutral" | "info" | "success" | "warning" | "danger";
  /** Shows a small dot in the tone's colour before the text, for a live status. */
  readonly dot?: boolean;
}
