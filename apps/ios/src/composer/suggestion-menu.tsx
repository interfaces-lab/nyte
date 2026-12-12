import { StyleSheet, useWindowDimensions, View } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import Animated, {
  Easing,
  FadeIn,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import type { LayoutAnimation, SharedValue } from "react-native-reanimated";
import { css, html } from "react-strict-dom";
import { CompletionIcon } from "./completion-icon.tsx";
import { GlassSurface } from "../ui/glass.tsx";
import { Inset } from "../ui/layout.tsx";
import { ACCESSIBILITY_FONT_SCALE, Row, rowHeights } from "../ui/row.tsx";
import { radii, sizes, space, typeScale, textStyles, textTones } from "../ui/theme.ts";
import { suggestionLabel, suggestionNotice } from "./completions.ts";
import type { Completion, Suggestion } from "./completions.ts";

const VISIBLE_ROWS = 5;

const RISE = { scale: 0.96, timing: { duration: 200, easing: Easing.out(Easing.cubic) } } as const;

function rise(): LayoutAnimation {
  "worklet";

  return {
    initialValues: { transform: [{ scale: RISE.scale }] },
    animations: { transform: [{ scale: withTiming(1, RISE.timing) }] },
  };
}

const ROWS_FADE = { delay: 100, duration: 130 } as const;

const rowsFadeIn = FadeIn.delay(ROWS_FADE.delay)
  .duration(ROWS_FADE.duration)
  .reduceMotion(ReduceMotion.Never);

/**
 * The `@` and `/` completion menu: one glass panel just above the capsule, across the same gutters
 * and on the same glass, with a line per suggestion, `label · detail`, the detail quieter, or two
 * lines at accessibility sizes. It shows five rows before it scrolls, and never reaches past the
 * header. It scales up out of the capsule as its glass materializes, and its rows fade in once the
 * glass has mostly formed, so they never sit on the sharp transcript. Under Reduce Motion
 * Reanimated skips the scale, and the glass and the rows still fade.
 */
export function SuggestionMenu({
  completion,
  onAccept,
  composerHeight,
  dock,
}: {
  completion: Completion;
  onAccept: (suggestion: Suggestion) => void;
  /** How far the composer reaches up from `dock`, notes included. */
  composerHeight: SharedValue<number>;
  /** The capsule's bottom edge, measured up from the window's. */
  dock: SharedValue<number>;
}) {
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const headerHeight = useHeaderHeight();
  const notice = suggestionNotice(completion);
  const rows = completion.list.kind === "ready" ? completion.list.value : [];
  const lines = fontScale >= ACCESSIBILITY_FONT_SCALE ? 2 : 1;

  const rowHeight =
    Math.max(
      rowHeights.single,
      typeScale.rowLabel.lineHeight * fontScale * lines + space.control * 2,
    ) + sizes.hairline;

  const shown =
    notice === undefined
      ? `${completion.trigger.kind}:${completion.trigger.query}`
      : `notice:${notice}`;

  const estimate = notice === undefined ? rows.length * rowHeight : rowHeights.single;
  const measured = useSharedValue({ shown: "", height: 0 });
  const measure = (height: number) => measured.set({ shown, height });

  const viewport = useAnimatedStyle(() => {
    const content = measured.get().shown === shown ? measured.get().height : estimate;
    const room = Math.max(
      0,
      windowHeight - dock.get() - composerHeight.get() - headerHeight - space.control,
    );

    return {
      height: Math.min(Math.max(rowHeights.single, content), rowHeight * VISIBLE_ROWS, room),
    };
  });

  return (
    <Inset start="composer" end="composer">
      <Animated.View entering={rise} style={[frame.panel, viewport]}>
        <GlassSurface variant="menu">
          <Animated.View entering={rowsFadeIn} style={frame.clip}>
            {notice === undefined ? (
              <LegendList
                key={completion.trigger.kind}
                data={rows}
                keyExtractor={suggestionId}
                estimatedItemSize={rowHeight}
                style={frame.list}
                recycleItems
                maintainVisibleContentPosition={false}
                keyboardShouldPersistTaps="always"
                keyboardDismissMode="none"
                showsVerticalScrollIndicator
                nestedScrollEnabled
                onContentSizeChange={(_width, height) => measure(height)}
                renderItem={({ item, index }) => (
                  <SuggestionRow
                    suggestion={item}
                    lines={lines}
                    last={index === rows.length - 1}
                    onAccept={onAccept}
                  />
                )}
              />
            ) : (
              <View onLayout={(event) => measure(event.nativeEvent.layout.height)}>
                <Inset>
                  <html.div style={styles.notice} aria-live="polite">
                    <html.span
                      style={[
                        textStyles.rowLabel,
                        completion.list.kind === "failed"
                          ? textTones.errorInk
                          : textTones.secondaryLabel,
                      ]}
                    >
                      {notice}
                    </html.span>
                  </html.div>
                </Inset>
              </View>
            )}
          </Animated.View>
        </GlassSurface>
      </Animated.View>
    </Inset>
  );
}

function SuggestionRow({
  suggestion,
  lines,
  last,
  onAccept,
}: {
  suggestion: Suggestion;
  lines: 1 | 2;
  last: boolean;
  onAccept: (suggestion: Suggestion) => void;
}) {
  const label = suggestionLabel(suggestion);
  const detail = suggestion.description;

  return (
    <Row
      height="line"
      leading={
        suggestion.kind === "file" ? (
          <CompletionIcon kind="file" path={suggestion.file.path} />
        ) : (
          <CompletionIcon kind={suggestion.kind} />
        )
      }
      title={
        <html.span style={[textStyles.rowLabel, lines === 1 ? styles.oneLine : styles.twoLines]}>
          {label}
          {detail === "" ? null : (
            <html.span style={textTones.secondaryLabel}>{` · ${detail}`}</html.span>
          )}
        </html.span>
      }
      separator={!last}
      accessibilityLabel={detail === "" ? label : `${label}, ${detail}`}
      onPress={() => onAccept(suggestion)}
    />
  );
}

function suggestionId(suggestion: Suggestion): string {
  return suggestion.id;
}

const frame = StyleSheet.create({
  panel: { transformOrigin: "bottom" },
  clip: {
    ...StyleSheet.absoluteFill,
    borderRadius: radii.group,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  list: { flex: 1 },
});

const styles = css.create({
  notice: {
    display: "flex",
    justifyContent: "center",
    minHeight: rowHeights.single - space.control * 2,
    paddingBlock: space.control,
  },
  oneLine: { lineClamp: 1, textAlign: "start" },
  twoLines: { lineClamp: 2, textAlign: "start" },
});
