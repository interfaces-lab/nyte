/** The space between a layout's children, in steps of the space scale: `2` is `space.s2`, `1.5` is `space.s1_5`. */
export type Gap = 0 | 0.5 | 1 | 1.5 | 2 | 3 | 4 | 6;

export interface StackOptions {
  /** Defaults to `column`. */
  readonly direction?: "row" | "column";
  /** Defaults to `2`, 8px. */
  readonly gap?: Gap;
  readonly align?: "start" | "center" | "end" | "stretch";
  readonly justify?: "start" | "center" | "end" | "between";
  readonly wrap?: boolean;
}
