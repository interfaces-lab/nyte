import { View, useWindowDimensions } from "react-native";
import { Skeleton } from "@nyte-ai/ui/skeleton";

const X_HEIGHT_OF_FONT_SIZE = 0.7;

/**
 * A placeholder for one line of text set in `line`: it takes the line's height at the current text
 * size, so the content that replaces it lands where the placeholder was.
 */
export function SkeletonLine({
  line,
  width,
}: {
  line: { readonly fontSize: number; readonly lineHeight: number };
  width: number | string;
}) {
  const scale = useWindowDimensions().fontScale;

  return (
    <View style={{ height: line.lineHeight * scale, justifyContent: "center" }}>
      <Skeleton width={width} height={Math.round(line.fontSize * scale * X_HEIGHT_OF_FONT_SIZE)} />
    </View>
  );
}
