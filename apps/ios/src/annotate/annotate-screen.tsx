import { router } from "expo-router";
import { useRef, useState } from "react";
import {
  Alert,
  Image,
  Keyboard,
  PanResponder,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import type { ViewInstance } from "react-native";
import { captureRef } from "react-native-view-shot";
import { Svg, Polyline } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { css, html } from "react-strict-dom";
import { prepareImage } from "../media/attachments.ts";
import { clearAnnotation, readAnnotation, writeAnnotation } from "../media/annotations.ts";
import type { AnnotationMark, AnnotationPoint } from "../media/annotations.ts";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { LegacyFloatingTitle } from "../ui/legacy-floating-title.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Bar, Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import {
  themes,
  space,
  sizes,
  iconSizes,
  radii,
  opacities,
  typeScale,
  textStyles,
  textTones,
} from "../ui/theme.ts";

const STROKE_COLORS = [
  { label: "Red", value: "#FF453A" },
  { label: "Yellow", value: "#FFD60A" },
  { label: "Green", value: "#30D158" },
  { label: "Blue", value: "#0A84FF" },
  { label: "White", value: "#FFFFFF" },
] as const;

const POINT_COLOR = STROKE_COLORS[0].value;

const ink = themes.dark;

const STROKE_WIDTH = 5;

const MARKER = 28;

const MARKER_RING = 2;

const SELECTION_GAP = 8;

const SELECTION_RING = MARKER + (SELECTION_GAP + 1) * 2;

const SWATCH_RING = 2;

const NUDGE = 0.05;

const TAP_TOLERANCE = 8;

interface Spot {
  x: number;
  y: number;
}

interface Canvas {
  width: number;
  height: number;
}

interface ResponderDeps {
  size: Canvas | undefined;
  saving: boolean;
  color: string;
  nextNumber: number;
  marks: readonly AnnotationMark[];
  addMark: (mark: AnnotationMark) => void;
  setDrawing: (points: readonly Spot[] | undefined) => void;
  setSelected: (n: number) => void;
}

function toSpot(x: number, y: number, size: Canvas): Spot {
  return {
    x: Math.min(1, Math.max(0, x / size.width)),
    y: Math.min(1, Math.max(0, y / size.height)),
  };
}

function fitPhoto(area: Canvas, aspect: number | null): Canvas {
  const width = Math.max(0, area.width - space.gutter * 2);
  const height = Math.max(0, area.height - space.gutter * 2);

  if (aspect === null || width === 0 || height === 0) return { width, height };

  return width / height > aspect
    ? { width: height * aspect, height }
    : { width, height: width / aspect };
}

function createAnnotateResponder(deps: ResponderDeps) {
  const { size, saving, color, nextNumber, marks, addMark, setDrawing, setSelected } = deps;
  const points = marks.flatMap((mark) => (mark.kind === "point" ? [mark.point] : []));
  let start: Spot | null = null;
  let stroke: readonly Spot[] | null = null;

  return PanResponder.create({
    onStartShouldSetPanResponder: () => !saving,
    onMoveShouldSetPanResponder: () => false,
    onPanResponderGrant: (event) => {
      if (size === undefined) return;
      start = toSpot(event.nativeEvent.locationX, event.nativeEvent.locationY, size);
      stroke = null;
    },
    onPanResponderMove: (event) => {
      if (start === null || size === undefined) return;
      const at = toSpot(event.nativeEvent.locationX, event.nativeEvent.locationY, size);

      if (stroke === null) {
        const dx = (at.x - start.x) * size.width;
        const dy = (at.y - start.y) * size.height;

        if (Math.hypot(dx, dy) < TAP_TOLERANCE) return;
        stroke = [start];
      }

      stroke = [...stroke, at];
      setDrawing(stroke);
    },
    onPanResponderRelease: (event) => {
      const drawn = stroke;
      const began = start;
      start = null;
      stroke = null;

      if (began === null || size === undefined) return;
      setDrawing(undefined);

      if (drawn !== null) {
        addMark({ kind: "stroke", color, points: drawn });

        return;
      }

      const at = toSpot(event.nativeEvent.locationX, event.nativeEvent.locationY, size);
      let nearest: AnnotationPoint | undefined;
      let distance = sizes.target / 2;
      for (const point of points) {
        const delta = Math.hypot((point.x - at.x) * size.width, (point.y - at.y) * size.height);
        if (delta > distance) continue;
        nearest = point;
        distance = delta;
      }
      if (nearest !== undefined) {
        setSelected(nearest.n);
        return;
      }
      addMark({ kind: "point", point: { n: nextNumber, ...at, comment: "" } });
      setSelected(nextNumber);
    },
    onPanResponderTerminate: () => {
      start = null;
      stroke = null;
      setDrawing(undefined);
    },
  });
}

export function AnnotateScreen({ imageId, uri }: { imageId: string; uri: string }) {
  const insets = useSafeAreaInsets();
  const [area, setArea] = useState<Canvas | undefined>(undefined);
  const [aspect, setAspect] = useState<number | null | undefined>(undefined);
  const [marks, setMarks] = useState(() => readAnnotation(imageId)?.marks ?? []);
  const [color, setColor] = useState<string>(POINT_COLOR);
  const [drawing, setDrawing] = useState<readonly Spot[] | undefined>(undefined);
  const [selected, setSelected] = useState<number | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const canvasRef = useRef<ViewInstance>(null);

  useMountEffect(() => {
    Image.getSize(
      uri,
      (width, height) => setAspect(width > 0 && height > 0 ? width / height : null),
      () => setAspect(null),
    );
  });

  const size = area === undefined || aspect === undefined ? undefined : fitPhoto(area, aspect);
  const points = marks.flatMap((mark) => (mark.kind === "point" ? [mark.point] : []));
  const strokes = marks.flatMap((mark) => (mark.kind === "stroke" ? [mark] : []));
  const selectedPoint = points.find((point) => point.n === selected);
  const hasMarks = marks.length > 0;

  const nextNumber =
    marks.reduce((max, mark) => (mark.kind === "point" ? Math.max(max, mark.point.n) : max), 0) + 1;

  const responder = createAnnotateResponder({
    size,
    saving,
    color,
    nextNumber,
    marks,
    addMark: (mark) => setMarks((current) => [...current, mark]),
    setDrawing,
    setSelected,
  });

  function writeComment(n: number, comment: string) {
    setMarks((current) =>
      current.map((mark) =>
        mark.kind === "point" && mark.point.n === n
          ? { kind: "point", point: { ...mark.point, comment } }
          : mark,
      ),
    );
  }

  function movePoint(n: number, dx: number, dy: number) {
    if (saving) return;
    setMarks((current) =>
      current.map((mark) =>
        mark.kind === "point" && mark.point.n === n
          ? {
              kind: "point",
              point: {
                ...mark.point,
                x: Math.min(1, Math.max(0, mark.point.x + dx)),
                y: Math.min(1, Math.max(0, mark.point.y + dy)),
              },
            }
          : mark,
      ),
    );
  }

  function undo() {
    const last = marks.at(-1);

    if (last === undefined) return;
    setMarks(marks.slice(0, -1));

    if (last.kind === "point" && last.point.n === selected) {
      setSelected(undefined);
      Keyboard.dismiss();
    }
  }

  function clear() {
    setMarks([]);
    setDrawing(undefined);
    setSelected(undefined);
  }

  function discard() {
    if (!hasMarks) {
      router.back();

      return;
    }

    Alert.alert("Discard Markup", "Your points and marks on this photo are removed.", [
      { text: "Keep Editing", style: "cancel" },
      { text: "Discard Markup", style: "destructive", onPress: () => router.back() },
    ]);
  }

  function closeComment() {
    setSelected(undefined);
    Keyboard.dismiss();
  }

  function addPoint() {
    setMarks((current) => [
      ...current,
      { kind: "point", point: { n: nextNumber, x: 0.5, y: 0.5, comment: "" } },
    ]);
    setSelected(nextNumber);
  }

  async function done() {
    if (saving) return;
    setSaving(true);
    setError(undefined);

    try {
      if (!hasMarks) {
        clearAnnotation(imageId);
        router.back();

        return;
      }

      const captured = await captureRef(canvasRef, { format: "jpg", quality: 0.9 });
      const image = await prepareImage(captured);
      writeAnnotation(imageId, {
        image,
        marks: marks.map((mark) =>
          mark.kind === "point"
            ? { kind: "point", point: { ...mark.point, comment: mark.point.comment.trim() } }
            : mark,
        ),
      });
      router.back();
    } catch {
      setError("Couldn’t save the markup. Try again.");
      setSaving(false);
    }
  }

  return (
    <DarkScheme>
      <View style={nativeStyles.screen}>
        <StatusBar barStyle="light-content" />
        <html.div style={styles.top(insets.top)}>
          <Bar justify="between">
            <html.div style={styles.group}>
              <GlassButton
                label="Cancel markup"
                systemImage="xmark"
                iconOnly
                busy={saving}
                onPress={discard}
              />
              <LegacyFloatingTitle title="Markup" />
            </html.div>
            <html.div style={styles.group}>
              <GlassButton
                label="Undo last mark"
                systemImage="arrow.uturn.backward"
                iconOnly
                disabled={!hasMarks}
                busy={saving}
                onPress={undo}
              />
              <GlassButton
                label="Clear marks"
                systemImage="trash"
                iconOnly
                disabled={!hasMarks}
                busy={saving}
                onPress={clear}
              />
              <GlassButton
                label="Save Markup"
                systemImage="checkmark"
                iconOnly
                busy={saving}
                onPress={() => void done()}
              />
            </html.div>
          </Bar>
        </html.div>
        <View
          style={nativeStyles.stage}
          onLayout={(event) =>
            setArea({
              width: event.nativeEvent.layout.width,
              height: event.nativeEvent.layout.height,
            })
          }
        >
          {size === undefined ? (
            <Loader size={iconSizes.row} color={ink.secondaryLabel} />
          ) : (
            <View style={size}>
              <View
                ref={canvasRef}
                collapsable={false}
                style={[nativeStyles.canvas, size]}
                {...responder.panHandlers}
              >
                <Image
                  source={{ uri }}
                  style={StyleSheet.absoluteFill}
                  resizeMode="contain"
                  accessible
                  accessibilityLabel={`Photo with ${points.length} points and ${strokes.length} strokes`}
                  accessibilityHint="Use Add Point, then the move controls to position a mark."
                />
                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                  {[...strokes, ...(drawing === undefined ? [] : [{ color, points: drawing }])].map(
                    (stroke, index) => (
                      <Polyline
                        key={index}
                        points={stroke.points
                          .map(
                            (point) =>
                              `${String(point.x * size.width)},${String(point.y * size.height)}`,
                          )
                          .join(" ")}
                        stroke={stroke.color}
                        strokeWidth={STROKE_WIDTH}
                        fill="none"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ),
                  )}
                </Svg>
                {points.map((point) => (
                  <html.div
                    key={point.n}
                    aria-hidden
                    style={[
                      styles.marker,
                      styles.at(
                        point.x * size.width - MARKER / 2,
                        point.y * size.height - MARKER / 2,
                      ),
                    ]}
                  >
                    <PointNumber n={point.n} />
                  </html.div>
                ))}
              </View>
              {selectedPoint === undefined ? null : (
                <html.div
                  aria-hidden
                  style={[
                    styles.selection,
                    styles.at(
                      selectedPoint.x * size.width - SELECTION_RING / 2,
                      selectedPoint.y * size.height - SELECTION_RING / 2,
                    ),
                  ]}
                />
              )}
            </View>
          )}
        </View>
        <KeyboardStickyView>
          <html.div style={[styles.controls, styles.bottom(insets.bottom + space.gutter)]}>
            <Bar>
              {STROKE_COLORS.map((swatch) => (
                <Pressable
                  key={swatch.value}
                  accessibilityRole="button"
                  accessibilityLabel={`${swatch.label} ink`}
                  accessibilityState={{ selected: color === swatch.value, disabled: saving }}
                  disabled={saving}
                  onPress={() => setColor(swatch.value)}
                >
                  <html.div
                    style={[styles.swatch, color === swatch.value && styles.swatchSelected]}
                  >
                    <html.div style={[styles.dot, styles.fill(swatch.value)]} />
                  </html.div>
                </Pressable>
              ))}
            </Bar>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Bar>
                <GlassButton
                  label="Add Point"
                  systemImage="plus"
                  busy={saving}
                  onPress={addPoint}
                />
                {points.map((point) => (
                  <Pressable
                    key={point.n}
                    accessibilityRole="button"
                    accessibilityLabel={`Point ${point.n}${point.comment === "" ? "" : `, ${point.comment}`}`}
                    accessibilityState={{ selected: point.n === selected, disabled: saving }}
                    disabled={saving}
                    onPress={() => setSelected(point.n)}
                  >
                    {({ pressed }) => (
                      <html.div
                        style={[
                          styles.chip,
                          point.n === selected && styles.chipSelected,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Inset>
                          <html.div style={styles.chipBody}>
                            <html.div style={styles.badge}>
                              <PointNumber n={point.n} />
                            </html.div>
                            <html.span style={[textStyles.cardButton, styles.ink(ink.label)]}>
                              {`Point ${point.n}`}
                            </html.span>
                          </html.div>
                        </Inset>
                      </html.div>
                    )}
                  </Pressable>
                ))}
              </Bar>
            </ScrollView>
            {selectedPoint === undefined ? null : (
              <>
                <Bar>
                  <html.span
                    aria-live="polite"
                    style={[textStyles.meta, styles.ink(ink.secondaryLabel), styles.grow]}
                  >
                    {`${Math.round(selectedPoint.x * 100)}% across, ${Math.round(selectedPoint.y * 100)}% down`}
                  </html.span>
                  <GlassButton
                    label={`Move point ${selectedPoint.n} left`}
                    systemImage="arrow.left"
                    iconOnly
                    busy={saving}
                    onPress={() => movePoint(selectedPoint.n, -NUDGE, 0)}
                  />
                  <GlassButton
                    label={`Move point ${selectedPoint.n} up`}
                    systemImage="arrow.up"
                    iconOnly
                    busy={saving}
                    onPress={() => movePoint(selectedPoint.n, 0, -NUDGE)}
                  />
                  <GlassButton
                    label={`Move point ${selectedPoint.n} down`}
                    systemImage="arrow.down"
                    iconOnly
                    busy={saving}
                    onPress={() => movePoint(selectedPoint.n, 0, NUDGE)}
                  />
                  <GlassButton
                    label={`Move point ${selectedPoint.n} right`}
                    systemImage="arrow.right"
                    iconOnly
                    busy={saving}
                    onPress={() => movePoint(selectedPoint.n, NUDGE, 0)}
                  />
                </Bar>
                <Bar>
                  <html.div style={styles.field}>
                    <Inset>
                      <TextInput
                        key={selectedPoint.n}
                        editable={!saving}
                        accessibilityLabel={`Comment for point ${selectedPoint.n}`}
                        value={selectedPoint.comment}
                        onChangeText={(text) => writeComment(selectedPoint.n, text)}
                        placeholder="What should change here?"
                        placeholderTextColor={ink.secondaryLabel}
                        selectionColor={ink.selectedAccent}
                        keyboardAppearance="dark"
                        returnKeyType="done"
                        onSubmitEditing={closeComment}
                        style={nativeStyles.input}
                      />
                    </Inset>
                  </html.div>
                  <GlassButton
                    label="Save comment"
                    systemImage="checkmark"
                    iconOnly
                    prominent
                    onPress={closeComment}
                  />
                </Bar>
              </>
            )}
            <Inset>
              <html.div style={styles.hint}>
                {error === undefined ? null : (
                  <html.p
                    role="alert"
                    style={[textStyles.meta, styles.ink(ink.errorInk), styles.flat]}
                  >
                    {error}
                  </html.p>
                )}
                {selectedPoint === undefined ? (
                  <html.div style={styles.status}>
                    {saving ? <Loader size={iconSizes.status} color={ink.secondaryLabel} /> : null}
                    <html.p style={[textStyles.meta, styles.ink(ink.secondaryLabel), styles.flat]}>
                      {saving
                        ? "Saving markup…"
                        : "Draw on the photo, or add a point and say what should change."}
                    </html.p>
                  </html.div>
                ) : null}
              </html.div>
            </Inset>
          </html.div>
        </KeyboardStickyView>
      </View>
    </DarkScheme>
  );
}

function PointNumber({ n }: { n: number }) {
  return (
    <html.span style={[textStyles.meta, textTones.inkOnSolid, styles.number]}>
      {String(n)}
    </html.span>
  );
}

const nativeStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: ink.paper },
  stage: { flex: 1, alignItems: "center", justifyContent: "center" },
  canvas: { borderRadius: radii.code, borderCurve: "continuous", overflow: "hidden" },
  input: {
    color: ink.label,
    fontSize: typeScale.content.fontSize,
    paddingVertical: space.control,
  },
});

const styles = css.create({
  top: (inset: number) => ({ paddingTop: inset }),
  controls: { display: "flex", flexDirection: "column", paddingTop: space.control },
  bottom: (inset: number) => ({ paddingBottom: inset }),
  group: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.control },
  ink: (color: string) => ({ color }),
  fill: (color: string) => ({ backgroundColor: color }),
  at: (x: number, y: number) => ({ position: "absolute", left: x, top: y }),
  marker: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: MARKER,
    height: MARKER,
    borderRadius: MARKER / 2,
    borderWidth: MARKER_RING,
    borderStyle: "solid",
    borderColor: ink.inkOnSolid,
    backgroundColor: POINT_COLOR,
  },
  selection: {
    width: SELECTION_RING,
    height: SELECTION_RING,
    borderRadius: SELECTION_RING / 2,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: ink.secondaryLabel,
  },
  number: { fontWeight: 600 },
  swatch: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.target,
    height: sizes.target,
    borderRadius: radii.capsule,
    borderWidth: SWATCH_RING,
    borderStyle: "solid",
    borderColor: "transparent",
  },
  swatchSelected: { borderColor: ink.inkOnSolid },
  dot: { width: sizes.glyphSlot, height: sizes.glyphSlot, borderRadius: radii.capsule },
  chip: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: sizes.target,
    borderRadius: radii.capsule,
    borderWidth: SWATCH_RING,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: ink.buttonFill,
  },
  chipSelected: { borderColor: ink.inkOnSolid },
  pressed: { opacity: opacities.pressed },
  chipBody: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.control },
  badge: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: iconSizes.row,
    height: iconSizes.row,
    borderRadius: radii.capsule,
    backgroundColor: POINT_COLOR,
  },
  field: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    flexGrow: 1,
    flexShrink: 1,
    minHeight: sizes.target,
    borderRadius: radii.capsule,
    backgroundColor: ink.buttonFill,
  },
  grow: { flexGrow: 1, flexShrink: 1 },
  hint: {
    display: "flex",
    flexDirection: "column",
    gap: space.tight,
    paddingTop: space.control,
  },
  status: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.control },
  flat: { margin: 0, textAlign: "start" },
});
