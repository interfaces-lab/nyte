import type { ReactNode } from "react";

import type { Gap } from "./stack.types.ts";

export interface CardOptions {
  /** Defaults to `raised`. */
  readonly variant?: "raised" | "outline" | "filled" | "floating";
  readonly title?: ReactNode;
  /** It needs a `title` or `actions`. */
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
  /**
   * The space around the content, in steps of the space scale. `0` lets it run to the edges.
   * Defaults to 4.
   */
  readonly padding?: 0 | 2 | 3 | 4;
  /** The space between the content's children, in steps of the space scale. Defaults to 2. */
  readonly gap?: Gap;
}
