/** The props `Skeleton` takes on the web and in React Native. */
export interface SkeletonOptions {
  /** `text` is a rounded bar 12px high. `block` has a card's corners. Defaults to `text`. */
  readonly variant?: "text" | "block";
  /** The width, in pixels or as a CSS length. Defaults to `"100%"`. */
  readonly width?: number | string;
  /** The height, in pixels or as a CSS length. Set it on every `block`. */
  readonly height?: number | string;
}

/** The props `Skeleton.Group` takes on the web and in React Native. */
export interface SkeletonGroupOptions {
  /** What is loading, read by screen readers, such as "Loading messages". */
  readonly label: string;
}
