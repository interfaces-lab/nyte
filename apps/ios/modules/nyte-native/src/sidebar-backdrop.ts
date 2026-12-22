import { requireNativeView } from "expo";
import type { ViewProps } from "react-native";

interface SidebarBackdropProps extends ViewProps {
  readonly progress: number;
  readonly appearance: "auto" | "light" | "dark";
}

export const SidebarBackdropView = requireNativeView<SidebarBackdropProps>(
  "NyteNative",
  "SidebarBackdropView",
);
