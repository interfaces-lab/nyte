export type KbdSize = "sm" | "md";

export type KbdVariant = "filled" | "keycap" | "plain";

export interface KbdOptions {
  /** The keys to press, in order, one entry per key, such as `["⌘", "K"]`. */
  readonly keys: readonly string[];
  /** Defaults to `sm`. */
  readonly size?: KbdSize;
  /** Defaults to `filled`. */
  readonly variant?: KbdVariant;
  readonly held?: boolean;
  readonly inverted?: boolean;
  readonly disabled?: boolean;
}
