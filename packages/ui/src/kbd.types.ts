/** How large a `Kbd`'s keys are. */
export type KbdSize = "sm" | "md";

/** How a `Kbd` draws its keys: one pill around them all, a cap per key, or bare text. */
export type KbdVariant = "pill" | "keycap" | "plain";

/** The props `Kbd` takes on the web and in React Native. */
export interface KbdOptions {
  /** The keys to press, in order, one entry per key, such as `["⌘", "K"]`. */
  readonly keys: readonly string[];
  /** How large the keys are. Defaults to `sm`. */
  readonly size?: KbdSize;
  /** How the keys are drawn. Defaults to `pill`. */
  readonly variant?: KbdVariant;
  /** Draws the keys as pressed, while the user holds the shortcut. */
  readonly held?: boolean;
  /** Recolours the keys to sit on a strong fill, such as a solid button. */
  readonly inverted?: boolean;
  /** Dims the keys. It doesn't turn the shortcut off. */
  readonly disabled?: boolean;
}
