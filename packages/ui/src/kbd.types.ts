export type KbdSize = "sm" | "md";

export type KbdVariant = "pill" | "keycap" | "plain";

export interface KbdOptions {
  /** The keys to press, in order, one entry per key, such as `["⌘", "K"]`. */
  readonly keys: readonly string[];
  /** Defaults to `sm`. */
  readonly size?: KbdSize;
  /** Defaults to `pill`. */
  readonly variant?: KbdVariant;
  readonly held?: boolean;
  readonly inverted?: boolean;
  readonly disabled?: boolean;
}
