import type { ReactNode } from "react";
import { contexts } from "react-strict-dom";
import { darkCustomProperties, ForcedScheme } from "./theme.ts";

/**
 * Draws its subtree in the dark palette whatever the system appearance, for camera and photo
 * surfaces. Tokens, `useTheme()` and the kit's SwiftUI hosts inside it all turn dark.
 */
export function DarkScheme({ children }: { children: ReactNode }) {
  return (
    <ForcedScheme value="dark">
      <contexts.ThemeProvider customProperties={darkCustomProperties}>
        {children}
      </contexts.ThemeProvider>
    </ForcedScheme>
  );
}
