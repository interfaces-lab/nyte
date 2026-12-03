import { useEffect } from "react";
import { View } from "react-native";
import type { DimensionValue } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { css, html } from "react-strict-dom";
import { Gutter } from "./layout.tsx";
import { Lane, Row } from "./row.tsx";
import { glyphs, layout, radii, states, useTheme } from "./theme.ts";

const PULSE_LOW = 0.4;

const PULSE_HIGH = 0.85;

const PULSE_MS = 850;

const LINE = 12;

const SMALL_LINE = 10;

const SECTION_TOP = 18;

const SECTION_LABEL = 64;

const GLYPH_RADIUS = 6;

const SECTIONS = [
  [62, 48, 70],
  [56, 42],
  [66, 52],
];

const SUBTITLES = [42, 56, 34];

function Skeleton({
  width,
  height,
  radius,
}: {
  width: DimensionValue;
  height: number;
  radius?: number;
}) {
  const theme = useTheme();
  const corner = radius ?? height / 2;
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(reduceMotion ? states.skeletonStill : PULSE_LOW);
  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reanimated pulse loop, restarted per reduced-motion setting
  useEffect(() => {
    if (reduceMotion) return;
    pulse.set(
      withRepeat(
        withTiming(PULSE_HIGH, { duration: PULSE_MS, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      ),
    );

    return () => cancelAnimation(pulse);
  }, [pulse, reduceMotion]);
  const animatedStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <Animated.View
      accessibilityElementsHidden
      style={[
        { width, height, borderRadius: corner, backgroundColor: theme.translucentCard },
        animatedStyle,
      ]}
    />
  );
}

export function SessionRowsSkeleton() {
  return (
    <Lane kind="list">
      {SECTIONS.map((section, sectionIndex) => (
        <html.div key={sectionIndex} style={styles.section}>
          <html.div style={styles.sectionHeader}>
            <Gutter start="inset" end="inset">
              <Skeleton width={SECTION_LABEL} height={SMALL_LINE} />
            </Gutter>
          </html.div>
          {section.map((width, index) => (
            <Row
              key={index}
              height="tall"
              last={index === section.length - 1}
              leading={<Skeleton width={glyphs.row} height={glyphs.row} radius={GLYPH_RADIUS} />}
              title={
                <View style={lines.stack}>
                  <Skeleton width={`${String(width)}%`} height={LINE} />
                  <Skeleton width={`${String(SUBTITLES[index] ?? 42)}%`} height={SMALL_LINE} />
                </View>
              }
            />
          ))}
        </html.div>
      ))}
    </Lane>
  );
}

export function TranscriptSkeleton() {
  return (
    <html.div style={styles.transcript}>
      <Gutter start="column" align="end">
        <Skeleton width="72%" height={46} radius={radii.bubble} />
      </Gutter>
      <Gutter end="answer">
        <html.div style={styles.lines}>
          <Skeleton width="92%" height={LINE} />
          <Skeleton width="84%" height={LINE} />
          <Skeleton width="52%" height={LINE} />
        </html.div>
      </Gutter>
    </html.div>
  );
}

const lines = {
  stack: { gap: layout.controlGap },
} as const;

const styles = css.create({
  section: { display: "flex", flexDirection: "column" },
  sectionHeader: { paddingTop: SECTION_TOP, paddingBottom: layout.controlGap },
  transcript: {
    display: "flex",
    flexDirection: "column",
    gap: layout.slotGap,
    paddingBlock: layout.gutter,
    width: "100%",
  },
  lines: { display: "flex", flexDirection: "column", gap: layout.slotGap },
});
