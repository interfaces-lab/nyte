import {
  ActionSheetIOS,
  FlatList,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { css, html } from "react-strict-dom";
import type { IdTerminal, TerminalsTerminal } from "@nyte-ai/sdk/server";
import { Text } from "@nyte-ai/ui/text";
import { Terminal } from "../../modules/nyte-terminal/src/terminal.tsx";
import { haptic } from "../ui/haptics.ts";
import { useScrollLayout } from "../ui/layout.tsx";
import { opacities, radii, sizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { useTerminalColors } from "./terminal-colors.ts";
import type { TerminalActions } from "./terminal-actions.ts";
import { startedByAgent, terminalState, terminalTitle } from "./terminal-list.ts";
import type { TerminalPool } from "./terminal-pool.ts";
import { TerminalTile } from "./terminal-tile.tsx";

const CARD_WIDTH = 172;
const CARD_RATIO = 0.74;

export function TerminalGrid({
  pages,
  shown,
  records,
  pool,
  actions,
  onListed,
  onShow,
}: {
  pages: readonly IdTerminal[];
  shown: IdTerminal | undefined;
  records: ReadonlyMap<IdTerminal, TerminalsTerminal>;
  pool: TerminalPool;
  actions: TerminalActions;
  onListed: () => void;
  onShow: (id: IdTerminal) => void;
}) {
  const theme = useTheme();
  const scroll = useScrollLayout({ extraTop: space.slot, extraBottom: space.gutter });
  const room = useWindowDimensions().width - 2 * space.gutter;
  const columns = Math.max(2, Math.floor((room + space.slot) / (CARD_WIDTH + space.slot)));
  const width = (room - (columns - 1) * space.slot) / columns;

  return (
    <FlatList
      key={columns}
      data={pages}
      numColumns={columns}
      onLayout={onListed}
      keyExtractor={(id) => id}
      style={[styles.fill, { backgroundColor: theme.groupedPage }]}
      contentContainerStyle={[scroll.contentContainerStyle, styles.content]}
      contentInsetAdjustmentBehavior={scroll.contentInsetAdjustmentBehavior}
      scrollIndicatorInsets={scroll.scrollIndicatorInsets}
      columnWrapperStyle={styles.row}
      renderItem={({ item }) => (
        <TerminalCard
          id={item}
          record={records.get(item)}
          chosen={item === shown}
          width={width}
          pool={pool}
          actions={actions}
          onShow={onShow}
        />
      )}
    />
  );
}

function TerminalCard({
  id,
  record,
  chosen,
  width,
  pool,
  actions,
  onShow,
}: {
  id: IdTerminal;
  record: TerminalsTerminal | undefined;
  chosen: boolean;
  width: number;
  pool: TerminalPool;
  actions: TerminalActions;
  onShow: (id: IdTerminal) => void;
}) {
  const theme = useTheme();
  const colors = useTerminalColors();
  const state = record === undefined ? undefined : terminalState(record);
  const title = record === undefined ? "Shell" : terminalTitle(record);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, state?.label].filter(Boolean).join(", ")}
      accessibilityHint="Hold for options"
      accessibilityState={{ selected: chosen }}
      onPress={() => {
        haptic("light");
        onShow(id);
      }}
      onLongPress={record === undefined ? undefined : () => showOptions(record, actions, pool)}
      style={({ pressed }) => [{ width }, pressed && { opacity: opacities.pressed }]}
    >
      <View
        style={[
          styles.picture,
          {
            height: width / CARD_RATIO,
            backgroundColor: theme.paper,
            boxShadow: theme.cardShadow,
            outlineColor: theme.accent,
            outlineWidth: chosen ? RING : 0,
          },
        ]}
      >
        <View style={styles.clip} pointerEvents="none">
          <Terminal
            terminal={pool.preview(id)}
            preview
            colors={colors}
            topInset={space.control}
            bottomInset={space.control}
            style={styles.fill}
          />
        </View>
      </View>
      <View style={styles.caption}>
        <TerminalTile terminal={record} page={theme.groupedPage} />
        <View style={styles.names}>
          <html.span style={[textStyles.cardButton, lines.one]}>{title}</html.span>
          <Text size="sm" tone="secondary" tabular style={lines.one}>
            <html.span style={state?.status === "failed" && textTones.errorInk}>
              {state?.label ?? "Starting…"}
            </html.span>
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

function showOptions(
  terminal: TerminalsTerminal,
  actions: TerminalActions,
  pool: TerminalPool,
): void {
  const job = startedByAgent(terminal);
  const running = terminal.exit === undefined;
  const choices = [
    ...(job ? [] : [{ label: "Rename…", run: () => actions.rename(terminal) }]),
    ...(running ? [{ label: "Stop", run: () => actions.stop(terminal) }] : []),
    ...(running || job
      ? []
      : [
          { label: "Rerun", run: () => actions.rerun(terminal, () => pool.restarted(terminal.id)) },
        ]),
    ...(job ? [] : [{ label: "Close Terminal", run: () => actions.close(terminal) }]),
  ];

  if (choices.length === 0) return;
  haptic("medium");
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title: terminalTitle(terminal),
      options: [...choices.map((choice) => choice.label), "Cancel"],
      cancelButtonIndex: choices.length,
      ...(job ? {} : { destructiveButtonIndex: choices.length - 1 }),
    },
    (index) => choices[index]?.run(),
  );
}

const RING = 2.5;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: space.gutter, gap: space.sheet },
  row: { gap: space.slot },
  picture: { borderRadius: radii.groupedCard, borderCurve: "continuous", outlineOffset: 0 },
  clip: {
    flex: 1,
    borderRadius: radii.groupedCard,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  caption: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: sizes.target,
    paddingTop: space.control,
    paddingHorizontal: space.tight,
  },
  names: { flexShrink: 1, minWidth: 0 },
});

const lines = css.create({ one: { lineClamp: 1, textAlign: "start" } });
