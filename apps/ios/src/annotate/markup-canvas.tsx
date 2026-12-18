import type { Ref } from "react";
import { Image, StyleSheet, View } from "react-native";
import type { ViewInstance } from "react-native";
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, { useAnimatedProps, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Polyline } from "react-native-svg";
import type { Spot } from "../media/staged-photos.ts";
import { markupInks, radii, sizes } from "../ui/theme.ts";
import type { MarkupInk } from "../ui/theme.ts";
import { nearestPoint, pointMarks } from "./markup-model.ts";
import type { Markup, MarkupAction } from "./markup-model.ts";
import { Marker, SelectionRing } from "./markup-marker.tsx";
import type { Size } from "./markup-marker.tsx";

const AnimatedPolyline = Animated.createAnimatedComponent(Polyline);

const STROKE_WIDTH = 5;

const TAP_TOLERANCE = 8;

const REACH = sizes.target / 2;

/**
 * The photo with its marks. A tap adds a point or picks the one under the finger, a drag draws in
 * the chosen ink, and a drag that starts on the picked point moves it. VoiceOver moves a point
 * with its actions instead. Only the photo and marks go into the saved image.
 */
export function MarkupCanvas({
  uri,
  size,
  markup,
  ink,
  saving,
  canvasRef,
  dispatch,
}: {
  uri: string;
  size: Size;
  markup: Markup;
  ink: MarkupInk;
  saving: boolean;
  canvasRef: Ref<ViewInstance>;
  dispatch: (action: MarkupAction) => void;
}) {
  const stroke = useSharedValue<readonly Spot[]>([]);
  const dragging = useSharedValue(-1);
  const drag = useSharedValue<Spot>({ x: 0, y: 0 });
  const points = pointMarks(markup.marks);
  const strokes = markup.marks.filter((mark) => mark.kind === "stroke");
  const selected = points.find((point) => point.number === markup.selected);
  const grab =
    selected === undefined ? undefined : { number: selected.number, x: selected.x, y: selected.y };

  const spotAt = (left: number, top: number): Spot => {
    "worklet";

    return {
      x: Math.min(1, Math.max(0, left / size.width)),
      y: Math.min(1, Math.max(0, top / size.height)),
    };
  };

  const tapAt = (spot: Spot) => {
    const near = nearestPoint(markup.marks, spot, size, REACH);

    dispatch(
      near === undefined ? { kind: "place", spot } : { kind: "select", number: near.number },
    );
  };

  const pan = usePanGesture({
    enabled: !saving,
    minDistance: TAP_TOLERANCE,
    onBegin: (event) => {
      "worklet";

      const at = spotAt(event.x, event.y);
      const reach =
        grab === undefined
          ? Infinity
          : Math.hypot((grab.x - at.x) * size.width, (grab.y - at.y) * size.height);
      const moving = grab !== undefined && reach <= REACH;
      dragging.set(moving ? grab.number : -1);
      drag.set(moving ? { x: grab.x, y: grab.y } : at);
      stroke.set(moving ? [] : [at]);
    },
    onUpdate: (event) => {
      "worklet";

      const at = spotAt(event.x, event.y);

      if (dragging.get() >= 0) drag.set(at);
      else stroke.set([...stroke.get(), at]);
    },
    onDeactivate: () => {
      "worklet";

      const number = dragging.get();

      if (number >= 0) {
        scheduleOnRN(dispatch, { kind: "move", number, spot: drag.get() });

        return;
      }

      if (stroke.get().length > 1) {
        scheduleOnRN(dispatch, { kind: "draw", ink, points: stroke.get() });
      }
    },
    onFinalize: () => {
      "worklet";

      stroke.set([]);
      dragging.set(-1);
    },
  });

  const tap = useTapGesture({
    enabled: !saving,
    onDeactivate: (event) => {
      "worklet";

      if (!event.canceled) scheduleOnRN(tapAt, spotAt(event.x, event.y));
    },
  });

  const gesture = useExclusiveGestures(pan, tap);

  const drawing = useAnimatedProps(() => ({ points: polyline(stroke.get(), size) }));

  return (
    <GestureDetector gesture={gesture}>
      <View style={size}>
        <View ref={canvasRef} collapsable={false} style={[frame.canvas, size]}>
          <Image
            source={{ uri }}
            style={StyleSheet.absoluteFill}
            resizeMode="contain"
            accessible
            accessibilityLabel={`Photo with ${String(points.length)} points and ${String(strokes.length)} strokes`}
            accessibilityHint="Tap to add a point. Drag to draw."
          />
          <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
            {strokes.map((mark, index) => (
              <Polyline
                // oxlint-disable-next-line react/no-array-index-key -- strokes are only added and undone at the end, so a stroke keeps its place
                key={index}
                points={polyline(mark.points, size)}
                stroke={markupInks[mark.ink]}
                strokeWidth={STROKE_WIDTH}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            <AnimatedPolyline
              animatedProps={drawing}
              stroke={markupInks[ink]}
              strokeWidth={STROKE_WIDTH}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
          {points.map((point) => (
            <Marker
              key={point.number}
              point={point}
              size={size}
              dragging={dragging}
              drag={drag}
              dispatch={dispatch}
            />
          ))}
        </View>
        {selected === undefined ? null : (
          <SelectionRing point={selected} size={size} dragging={dragging} drag={drag} />
        )}
      </View>
    </GestureDetector>
  );
}

function polyline(spots: readonly Spot[], size: Size): string {
  "worklet";

  return spots
    .map((spot) => `${String(spot.x * size.width)},${String(spot.y * size.height)}`)
    .join(" ");
}

const frame = StyleSheet.create({
  canvas: { borderRadius: radii.code, borderCurve: "continuous", overflow: "hidden" },
});
