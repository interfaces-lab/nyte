import { createContext } from "react";
import type { ReactElement, ReactNode } from "react";

/** The sizes a scope can give its controls: the ones every NDS control comes in. */
export type ControlSize = "sm" | "md" | "lg";

const NDS_SIZE: ControlSize = "md";

/** The size a control takes when its caller passes none. */
export const ControlSizeContext = createContext<ControlSize>(NDS_SIZE);

/** Gives the controls inside NDS's own default size, for a popup that portals out of a scope. */
export function DefaultControlSize({ children }: { readonly children: ReactNode }): ReactElement {
  return <ControlSizeContext value={NDS_SIZE}>{children}</ControlSizeContext>;
}
