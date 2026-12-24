import type { ReactNode } from "react";
import "./out/kit.css";
import "./out/tokens.css";
import "./elyx.css";

export function RenderRoot({ children }: { readonly children: ReactNode }) {
  return <>{children}</>;
}
