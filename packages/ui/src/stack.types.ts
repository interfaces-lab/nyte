/** The space between a layout's children, in steps of the space scale: `2` is `space.s2`. */
export type Gap = 0 | 1 | 2 | 3 | 4 | 6;

/** The props `Stack` takes on the web and in React Native. */
export interface StackOptions {
  /** Whether the children run down in a column or across in a row. Defaults to `column`. */
  readonly direction?: "row" | "column";
  /** The space between the children. Defaults to `2`, 8px. */
  readonly gap?: Gap;
  /** How the children line up across the stack's direction. */
  readonly align?: "start" | "center" | "end" | "stretch";
  /** How the children spread along the stack's direction. `between` pushes them to both ends. */
  readonly justify?: "start" | "center" | "end" | "between";
  /** Lets the children wrap onto more lines when they don't fit. */
  readonly wrap?: boolean;
}
