import type { ReactNode } from "react";

import type { Gap } from "./stack.types.ts";

/** The props `Card` takes on the web and in React Native. */
export interface CardOptions {
  /** How the card is set apart from what's behind it. Defaults to `raised`. */
  readonly variant?: "raised" | "outline" | "filled" | "floating";
  /** The card's heading, rendered as an `h3`. */
  readonly title?: ReactNode;
  /** A sentence under the title that says what the card shows. It needs a `title` or `actions`. */
  readonly description?: ReactNode;
  /** Buttons or other controls at the end of the title row. */
  readonly actions?: ReactNode;
  /**
   * The space around the content, in steps of the space scale. `0` lets it run to the edges.
   * Defaults to 4.
   */
  readonly padding?: 0 | 2 | 3 | 4;
  /** The space between the content's children, in steps of the space scale. Defaults to 2. */
  readonly gap?: Gap;
}
