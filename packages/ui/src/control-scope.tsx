import { create, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";

import { ControlSizeContext } from "./control-size.tsx";
import type { ControlSize } from "./control-size.tsx";
import { pillControls } from "./styles/tokens.stylex.ts";

const styles = create({
  scope: { display: "contents" },
});

/** Sets the size a control takes when its caller passes none; `shape="pill"` also gives every control inside fully round ends. Without a shape it adds no element. */
export function ControlScope({
  shape,
  size,
  children,
}: {
  readonly shape?: "pill";
  readonly size: ControlSize;
  readonly children: ReactNode;
}): ReactElement {
  const sized = <ControlSizeContext value={size}>{children}</ControlSizeContext>;

  if (shape === undefined) return sized;

  return (
    <div data-slot="control-scope" data-shape={shape} {...props(pillControls, styles.scope)}>
      {sized}
    </div>
  );
}
