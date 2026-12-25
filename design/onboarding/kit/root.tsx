import type { ReactNode } from "react";
import "../../nds/kit/out/nds.css";
import "./out/app.css";
import "../../nds/kit/elyx.css";
import "../../shipped/desktop/kit/elyx.css";

export function RenderRoot({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}
