/** The props `Skeleton` takes on the web and in React Native. */
export interface SkeletonOptions {
  readonly variant?: "text" | "block";
  readonly width?: number | string;
  readonly height?: number | string;
}

/** The props `Skeleton.Group` takes on the web and in React Native. */
export interface SkeletonGroupOptions {
  readonly label: string;
}
