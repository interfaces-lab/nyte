import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { layoutStyles as styles } from "./layout.stylex.ts";
import { usePane } from "./pane-layout.tsx";

/** A pane's bar: a title and its actions, ruled off from the content below. */
export function PaneHeader({
  children,
  style,
}: {
  readonly children: ReactNode;
  readonly style?: StyleXStyles;
}): ReactElement {
  return <div {...props(styles.header, hairline.blockEnd, style)}>{children}</div>;
}

/** The pane's name: quiet until its pane has the focus, so the focused pane reads at a glance. */
export function PaneTitle({ children }: { readonly children: ReactNode }): ReactElement {
  const pane = usePane();

  return (
    <span {...props(text.sm, styles.title, pane.focused && styles.titleFocused)}>{children}</span>
  );
}

export function PaneActions({ children }: { readonly children: ReactNode }): ReactElement {
  return <span {...props(styles.actions)}>{children}</span>;
}
