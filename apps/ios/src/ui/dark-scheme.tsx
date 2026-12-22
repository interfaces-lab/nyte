import type { ReactNode } from "react";
import { contexts } from "react-strict-dom";
import { darkCustomProperties, ForcedScheme } from "./theme.ts";

export function DarkScheme({ children }: { children: ReactNode }) {
  return (
    <ForcedScheme value="dark">
      <contexts.ThemeProvider customProperties={darkCustomProperties}>
        {children}
      </contexts.ThemeProvider>
    </ForcedScheme>
  );
}
