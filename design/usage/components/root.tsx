import type { ReactNode } from "react";
import "../../nds/kit/out/nds.css";
import "../../nds/kit/elyx.css";

export function RenderRoot({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}
