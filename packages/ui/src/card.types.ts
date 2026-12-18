import type { ReactNode } from "react";

import type { Gap } from "./stack.types.ts";

/** The props `Card` takes on the web and in React Native. */
export interface CardOptions {
  readonly variant?: "raised" | "outline" | "filled" | "floating";
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
  readonly padding?: 0 | 2 | 3 | 4;
  readonly gap?: Gap;
}
