import type { ReactNode } from "react";
import "./out/nds.css";
import "./elyx.css";

export function RenderRoot({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}
