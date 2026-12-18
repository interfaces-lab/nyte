/** How large a `Kbd`'s keys are. */
export type KbdSize = "sm" | "md";

/** How a `Kbd` draws its keys: one pill around them all, a cap per key, or bare text. */
export type KbdVariant = "pill" | "keycap" | "plain";

/** The props `Kbd` takes on the web and in React Native. */
export interface KbdOptions {
  readonly keys: readonly string[];
  readonly size?: KbdSize;
  readonly variant?: KbdVariant;
  readonly held?: boolean;
  readonly inverted?: boolean;
  readonly disabled?: boolean;
}
