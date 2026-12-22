import { props } from "@stylexjs/stylex";
import type { CompiledStyles, StyleXArray } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { useWindowActive } from "../lib/window-active.ts";
import { shellLayoutStyles } from "./window.stylex.ts";

export function WindowShell({
  xstyle,
  children,
}: {
  readonly xstyle: StyleXArray<CompiledStyles | false>;
  readonly children: ReactNode;
}): ReactElement {
  const active = useWindowActive();

  return (
    <div data-nyte-shell="" {...props(xstyle, !active && shellLayoutStyles.shellInactive)}>
      {children}
    </div>
  );
}
