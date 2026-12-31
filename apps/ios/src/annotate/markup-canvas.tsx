import { useState } from "react";
import type { Ref } from "react";
import { Image, StyleSheet, View } from "react-native";
import type { ViewInstance } from "react-native";
import {
  GestureDetector,
  GestureStateManager,
  useExclusiveGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import type { GestureTouchEvent } from "react-native-gesture-handler";
import Animated, {
  useAnimatedProps,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Path } from "react-native-svg";
import type { Point, Zoom } from "../chat/photo-viewer-geometry.ts";
import type { Spot } from "../media/staged-photos.ts";
import { markupInks, radii, sizes } from "../ui/theme.ts";
import type { MarkupInk } from "../ui/theme.ts";
import {
  completedSegment,
  liveStrokePath,
  markupSpot,
  movePhoto,
  strokePath,
} from "./markup-geometry.ts";
import { nearestPoint, pointMarks } from "./markup-model.ts";
import type { Markup, MarkupAction } from "./markup-model.ts";
import { Marker, SelectionRing } from "./markup-marker.tsx";
import type { Size } from "./markup-marker.tsx";

const AnimatedPath = Animated.createAnimatedComponent(Path);

const PEN = {
  strokeWidth: 5,
  fill: "none",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const TAP_TOLERANCE = 8;

const REACH = sizes.target / 2;

/** Draw on a zoomable photo, keeping the captured view in the original coordinate space. */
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
  const stroke = useSharedValue<Spot[]>([]);
  const [segments, setSegments] = useState<readonly (readonly Spot[])[]>([]);
  const dragging = useSharedValue(-1);
  const drag = useSharedValue<Spot>({ x: 0, y: 0 });
  const points = pointMarks(markup.marks);
  const strokes = markup.marks.filter((mark) => mark.kind === "stroke");
  const selected = points.find((point) => point.number === markup.selected);
  const grab =
    selected === undefined ? undefined : { number: selected.number, x: selected.x, y: selected.y };
  const { zoom, transform, pinch, move } = usePhotoZoom(size, saving, grab);
  const appendSegment = (segment: readonly Spot[]) => setSegments((prev) => [...prev, segment]);

  const tapAt = (spot: Spot) => {
    const near = nearestPoint(markup.marks, spot, size, REACH);

    dispatch(
      near === undefined ? { kind: "place", spot } : { kind: "select", number: near.number },
    );
  };

  const pan = usePanGesture({
    enabled: !saving,
    maxPointers: 1,
    onTouchesDown: singleFinger,
    minDistance: TAP_TOLERANCE,
    onBegin: (event) => {
      "worklet";

      const at = markupSpot(event, size, zoom.get());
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

      const at = markupSpot(event, size, zoom.get());

      if (dragging.get() >= 0) drag.set(at);
      else {
        stroke.modify((samples) => {
          samples.push(at);
          return samples;
        });
        const segment = completedSegment(stroke.get());
        if (segment !== undefined) scheduleOnRN(appendSegment, segment);
      }
    },
    onDeactivate: (event) => {
      "worklet";

      if (event.canceled) return;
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

      if (stroke.get().length > 1) scheduleOnRN(setSegments, []);
      stroke.set([]);
      dragging.set(-1);
    },
  });

  const tap = useTapGesture({
    enabled: !saving,
    onTouchesDown: singleFinger,
    onDeactivate: (event) => {
      "worklet";

      if (!event.canceled) scheduleOnRN(tapAt, markupSpot(event, size, zoom.get()));
    },
  });

  const mark = useExclusiveGestures(pan, tap);
  const gesture = useSimultaneousGestures(mark, pinch, move);
  const mounted = segments.length;
  const drawing = useAnimatedProps(() => ({ d: liveStrokePath(stroke.get(), size, mounted) }));

  return (
    <GestureDetector gesture={gesture}>
      <View style={[frame.canvas, size]}>
        <Animated.View style={[size, transform]}>
          <View ref={canvasRef} collapsable={false} style={[frame.canvas, size]}>
            <Image
              source={{ uri }}
              style={StyleSheet.absoluteFill}
              resizeMode="contain"
              accessible
              accessibilityLabel={`Photo with ${String(points.length)} points and ${String(strokes.length)} strokes`}
              accessibilityHint="Tap to add a point. Drag to draw. Pinch to zoom and drag with two fingers to move."
            />
            <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
              {strokes.map((mark, index) => (
                <Stroke
                  // oxlint-disable-next-line react/no-array-index-key -- strokes are only added and undone at the end, so a stroke keeps its place
                  key={index}
                  points={mark.points}
                  size={size}
                  ink={mark.ink}
                />
              ))}
              {segments.map((segment, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- segments are appended during one stroke and cleared together
                <Stroke key={index} points={segment} size={size} ink={ink} />
              ))}
              <AnimatedPath {...PEN} animatedProps={drawing} stroke={markupInks[ink]} />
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
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

function Stroke({ points, size, ink }: { points: readonly Spot[]; size: Size; ink: MarkupInk }) {
  return <Path {...PEN} d={strokePath(points, size)} stroke={markupInks[ink]} />;
}

function singleFinger(event: GestureTouchEvent) {
  "worklet";
  if (event.numberOfTouches > 1) GestureStateManager.fail(event.handlerTag);
}

const FIT = { x: 0, y: 0, scale: 1 };

function usePhotoZoom(
  size: Size,
  saving: boolean,
  selected: (Spot & { number: number }) | undefined,
) {
  const zoom = useSharedValue<Zoom>(FIT);
  const start = useSharedValue<{ zoom: Zoom; focal: Point } | null>(null);
  const transform = useAnimatedStyle(() => {
    const { x, y, scale } = zoom.get();
    return {
      transform: [{ translateX: x * size.width }, { translateY: y * size.height }, { scale }],
    };
  });

  useAnimatedReaction(
    () => selected?.number,
    (next, previous) => {
      if (next === previous || selected === undefined) return;
      const { scale, x, y } = zoom.get();
      if (
        Math.abs((selected.x - 0.5) * scale + x) > 0.5 ||
        Math.abs((selected.y - 0.5) * scale + y) > 0.5
      ) {
        zoom.set(FIT);
      }
    },
  );

  const pinch = usePinchGesture({
    enabled: !saving,
    onActivate: (event) => {
      "worklet";
      start.set({ zoom: zoom.get(), focal: { x: event.focalX, y: event.focalY } });
    },
    onUpdate: (event) => {
      "worklet";
      const initial = start.get();
      if (initial === null) return;
      zoom.set(
        movePhoto(
          initial.zoom,
          size,
          initial.focal,
          { x: event.focalX, y: event.focalY },
          initial.zoom.scale * event.scale,
        ),
      );
    },
    onFinalize: () => {
      "worklet";
      start.set(null);
    },
  });

  const move = usePanGesture({
    enabled: !saving,
    minPointers: 2,
    maxPointers: 2,
    onUpdate: (event) => {
      "worklet";
      if (start.get() !== null || event.numberOfPointers !== 2) return;
      const current = zoom.get();
      zoom.set(
        movePhoto(
          current,
          size,
          { x: 0, y: 0 },
          { x: event.changeX, y: event.changeY },
          current.scale,
        ),
      );
    },
  });

  return { zoom, transform, pinch, move };
}

const frame = StyleSheet.create({
  canvas: { borderRadius: radii.code, borderCurve: "continuous", overflow: "hidden" },
});
