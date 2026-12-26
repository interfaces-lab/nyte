import { requireNativeView } from "expo";
import type { ViewProps } from "react-native";

export interface ScrollEdgeProps extends ViewProps {
  readonly edge: "top" | "bottom";
  /** Whether the scroll view draws its edge effect under this view. True by default. */
  readonly effect?: boolean;
}

export const ScrollEdgeView = requireNativeView<ScrollEdgeProps>("NyteNative", "ScrollEdgeView");
