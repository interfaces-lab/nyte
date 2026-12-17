import { requireNativeView } from "expo";
import type { ViewProps } from "react-native";

export interface ScrollEdgeProps extends ViewProps {
  readonly edge: "top" | "bottom";
}

export const ScrollEdgeView = requireNativeView<ScrollEdgeProps>("NyteNative", "ScrollEdgeView");
