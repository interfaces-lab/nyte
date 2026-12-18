/** The space between a layout's children, in steps of the space scale: `2` is `space.s2`. */
export type Gap = 0 | 1 | 2 | 3 | 4 | 6;

/** The props `Stack` takes on the web and in React Native. */
export interface StackOptions {
  readonly direction?: "row" | "column";
  readonly gap?: Gap;
  readonly align?: "start" | "center" | "end" | "stretch";
  readonly justify?: "start" | "center" | "end" | "between";
  readonly wrap?: boolean;
}
