import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { css } from "react-strict-dom";
import type { PointMark, Spot } from "../media/staged-photos.ts";
import { markupInks, textTones, tokens } from "../ui/theme.ts";
import { NUDGE } from "./markup-model.ts";
import type { MarkupAction } from "./markup-model.ts";
import { Text } from "@nyte-ai/ui/text";

const MARKER = { size: 28, ring: 2 } as const;

const SELECTION_SIZE = MARKER.size + 18;

const NUDGES = [
  { name: "left", label: "Move left", x: -NUDGE, y: 0 },
  { name: "right", label: "Move right", x: NUDGE, y: 0 },
  { name: "up", label: "Move up", x: 0, y: -NUDGE },
  { name: "down", label: "Move down", x: 0, y: NUDGE },
] as const;

/** The photo's size in points. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A numbered point. It follows the finger while dragged, and VoiceOver moves it with its actions. */
export function Marker({
  point,
  size,
  dragging,
  drag,
  dispatch,
}: {
  point: PointMark;
  size: Size;
  dragging: SharedValue<number>;
  drag: SharedValue<Spot>;
  dispatch: (action: MarkupAction) => void;
}) {
  const placed = useAnimatedStyle(() => {
    const at = dragging.get() === point.number ? drag.get() : point;

    return { left: at.x * size.width - MARKER.size / 2, top: at.y * size.height - MARKER.size / 2 };
  });

  return (
    <Animated.View
      accessible
      accessibilityLabel={`Point ${String(point.number)}${point.comment === "" ? "" : `, ${point.comment}`}`}
      accessibilityValue={{ text: `${percent(point.x)}% across, ${percent(point.y)}% down` }}
      accessibilityActions={[{ name: "activate", label: "Edit comment" }, ...NUDGES]}
      onAccessibilityAction={(event) => {
        const nudge = NUDGES.find((candidate) => candidate.name === event.nativeEvent.actionName);

        if (nudge === undefined) {
          dispatch({ kind: "select", number: point.number });

          return;
        }

        dispatch({
          kind: "move",
          number: point.number,
          spot: { x: point.x + nudge.x, y: point.y + nudge.y },
        });
      }}
      style={[frame.marker, placed]}
    >
      <PointNumber number={point.number} />
    </Animated.View>
  );
}

/** The dashed ring round the point whose comment is open, drawn outside the saved image. */
export function SelectionRing({
  point,
  size,
  dragging,
  drag,
}: {
  point: PointMark;
  size: Size;
  dragging: SharedValue<number>;
  drag: SharedValue<Spot>;
}) {
  const placed = useAnimatedStyle(() => {
    const at = dragging.get() === point.number ? drag.get() : point;

    return {
      left: at.x * size.width - SELECTION_SIZE / 2,
      top: at.y * size.height - SELECTION_SIZE / 2,
    };
  });

  return <Animated.View pointerEvents="none" style={[frame.ring, placed]} />;
}

/** A point's number in a filled disc, on the photo and in the point's chip. */
export function PointNumber({ number }: { number: number }) {
  return (
    <Text size="base" tone="secondary" tabular style={[textTones.inkOnSolid, styles.number]}>
      {String(number)}
    </Text>
  );
}

function percent(fraction: number): string {
  return String(Math.round(fraction * 100));
}

const frame = StyleSheet.create({
  marker: {
    position: "absolute",
    width: MARKER.size,
    height: MARKER.size,
    borderRadius: MARKER.size / 2,
    borderWidth: MARKER.ring,
    borderColor: markupInks.white,
    backgroundColor: markupInks.red,
    alignItems: "center",
    justifyContent: "center",
  },
  ring: {
    position: "absolute",
    width: SELECTION_SIZE,
    height: SELECTION_SIZE,
    borderRadius: SELECTION_SIZE / 2,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: markupInks.white,
  },
});

const styles = css.create({
  number: { fontWeight: 600, color: tokens.inkOnSolid },
});
