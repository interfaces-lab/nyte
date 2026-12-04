import { StyleSheet, useWindowDimensions, View } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { css, html } from "react-strict-dom";
import { CompletionIcon } from "./completion-icon.tsx";
import { Inset } from "../ui/layout.tsx";
import { Row, rowHeights } from "../ui/row.tsx";
import { useTheme, space, radii, typeScale, textStyles, textTones } from "../ui/theme.ts";
import { suggestionKey, suggestionLabel, suggestionNotice } from "./completions.ts";
import type { Completion, Suggestion } from "./completions.ts";

const VISIBLE_ROWS = 5;

/** The `@` and `/` completion popover above the composer. */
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
  const theme = useTheme();
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const headerHeight = useHeaderHeight();
  const notice = suggestionNotice(completion);
  const rows = completion.list.kind === "ready" ? completion.list.value : [];

  const rowHeight = Math.max(
    rowHeights.compact,
    (typeScale.rowLabel.lineHeight + typeScale.meta.lineHeight) * fontScale + space.control * 2,
  );

  const padding = space.slot * 2;
  const contentHeight = notice === undefined ? rows.length * rowHeight : rowHeights.compact;

  const viewport = useAnimatedStyle(() => ({
    height: Math.max(
      rowHeights.compact + padding,
      Math.min(
        contentHeight + padding,
        rowHeight * VISIBLE_ROWS + padding,
        windowHeight - dock.get() - composerHeight.get() - headerHeight - space.control,
      ),
    ),
  }));

  return (
    <Inset>
      <Animated.View
        style={[
          frame.popover,
          { backgroundColor: theme.elevated, boxShadow: theme.elevatedShadow },
          viewport,
        ]}
      >
        <View style={frame.clip}>
          {notice === undefined ? (
            <LegendList
              key={`${completion.trigger.kind}:${completion.trigger.query}`}
              data={rows}
              keyExtractor={suggestionKey}
              estimatedItemSize={rowHeight}
              style={frame.list}
              contentContainerStyle={frame.content}
              recycleItems
              maintainVisibleContentPosition={false}
              keyboardShouldPersistTaps="always"
              keyboardDismissMode="none"
              showsVerticalScrollIndicator
              nestedScrollEnabled
              renderItem={({ item }) => (
                <Row
                  lane="menu"
                  height="compact"
                  leading={
                    item.kind === "file" ? (
                      <CompletionIcon kind="file" path={item.label} />
                    ) : (
                      <CompletionIcon kind={item.kind} />
                    )
                  }
                  title={suggestionLabel(item)}
                  subtitle={item.detail === "" ? undefined : item.detail}
                  accessibilityLabel={`${suggestionLabel(item)}, ${item.detail}`}
                  onPress={() => onAccept(item)}
                />
              )}
            />
          ) : (
            <Inset>
              <html.div style={styles.notice} aria-live="polite">
                <html.span
                  style={[
                    textStyles.content,
                    completion.list.kind === "failed"
                      ? textTones.errorInk
                      : textTones.secondaryLabel,
                  ]}
                >
                  {notice}
                </html.span>
              </html.div>
            </Inset>
          )}
        </View>
      </Animated.View>
    </Inset>
  );
}

const frame = StyleSheet.create({
  popover: { borderRadius: radii.bubble, borderCurve: "continuous" },
  clip: {
    ...StyleSheet.absoluteFill,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  list: { flex: 1 },
  content: { paddingVertical: space.slot },
});

const styles = css.create({
  notice: {
    display: "flex",
    justifyContent: "center",
    minHeight: rowHeights.compact,
    paddingBlock: space.slot,
  },
});
