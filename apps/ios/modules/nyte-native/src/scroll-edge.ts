import { requireNativeView } from "expo";
import type { ViewProps } from "react-native";

/** Props for {@link ScrollEdgeView}. */
export interface ScrollEdgeProps extends ViewProps {
  /** Which edge of the screen's scroll view the view covers and blurs. */
  readonly edge: "top" | "bottom";
}

/**
 * A native view that sits over the top or bottom edge of the screen's largest scroll view.
 * On iOS 26 the system blurs the content scrolling under it, behind the controls it holds.
 * Earlier systems draw no effect.
 */
export const ScrollEdgeView = requireNativeView<ScrollEdgeProps>("NyteNative", "ScrollEdgeView");
