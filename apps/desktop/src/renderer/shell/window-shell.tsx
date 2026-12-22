import { props } from "@stylexjs/stylex";
import type { CompiledStyles, StyleXArray } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { useWindowActive } from "../lib/window-active.ts";
import { shellLayoutStyles } from "./layout.stylex.ts";

/** A window's root, whose material recedes while another window is in front. */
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
