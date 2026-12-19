import { requireNativeView } from "expo";
import type { ViewProps } from "react-native";

interface SidebarBackdropProps extends ViewProps {
  readonly progress: number;
  readonly appearance: "auto" | "light" | "dark";
}

/**
 * A native material blur behind the sidebar. `progress` from 0 to 1 takes it from clear to full
 * blur, and `appearance` forces a light or dark material or follows the system.
 */
export const SidebarBackdropView = requireNativeView<SidebarBackdropProps>(
  "NyteNative",
  "SidebarBackdropView",
);
