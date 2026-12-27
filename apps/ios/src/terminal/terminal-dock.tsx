import { useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { IdTerminal, TerminalsTerminal } from "@nyte-ai/sdk/server";
import { BAR_BUTTON } from "../inbox/composer-fold.tsx";
import { homeBarMargin } from "../inbox/home-bar.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { GlassDisc, GlassSurface } from "../ui/glass.tsx";
import { haptic } from "../ui/haptics.ts";
import { radii, sizes, space, useTheme } from "../ui/theme.ts";
import { terminalState, terminalTitle } from "./terminal-list.ts";
import type { PrimaryAction } from "./terminal-list.ts";
import { TerminalTile } from "./terminal-tile.tsx";

const BAR_GLYPH = 22;

export function terminalDockReserve(safeBottom: number): number {
  return homeBarMargin(safeBottom) + BAR_BUTTON + space.control;
}

export function TerminalDock({
  pages,
  shown,
  records,
  action,
  canStart,
  onAll,
  onShow,
  onNew,
  onAction,
}: {
  pages: readonly IdTerminal[];
  shown: IdTerminal | undefined;
  records: ReadonlyMap<IdTerminal, TerminalsTerminal>;
  action: PrimaryAction;
  canStart: boolean;
  onAll: () => void;
  onShow: (id: IdTerminal) => void;
  onNew: () => void;
  onAction: () => void;
}) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();

  return (
    <View
      pointerEvents="box-none"
      style={[frame.dock, { paddingBottom: homeBarMargin(insets.bottom) }]}
    >
      <BarButton label="All Terminals" onPress={onAll}>
        <GlassDisc diameter={BAR_BUTTON}>
          <BarSymbol name="square.grid.2x2" />
        </GlassDisc>
      </BarButton>
      <View style={frame.middle}>
        <GlassSurface variant="compact">
          <View style={frame.capsule}>
            <Tiles pages={pages} shown={shown} records={records} onShow={onShow} />
            <BarButton label="New Terminal" disabled={!canStart} onPress={onNew}>
              <View style={frame.slot}>
                <BarSymbol name="plus" />
              </View>
            </BarButton>
          </View>
        </GlassSurface>
      </View>
      {action === "rerun" ? (
        <GlassButton
          label="Rerun"
          systemImage="arrow.clockwise"
          size="bar"
          prominent
          onPress={onAction}
        />
      ) : action === "stop" ? (
        <GlassButton
          label="Stop"
          systemImage="stop.fill"
          size="bar"
          tone="danger"
          onPress={onAction}
        />
      ) : action === "take" ? (
        <GlassButton
          label="Type Here"
          systemImage="keyboard"
          size="bar"
          prominent
          accessibilityLabel="Type on this phone"
          onPress={onAction}
        />
      ) : action === "none" ? (
        <View style={frame.spacer} />
      ) : (
        <BarButton label="Show Keyboard" disabled={action === "wait"} onPress={onAction}>
          <GlassDisc diameter={BAR_BUTTON}>
            <SymbolView
              name="keyboard"
              size={BAR_GLYPH}
              weight="medium"
              tintColor={action === "wait" ? theme.tertiaryLabel : theme.label}
            />
          </GlassDisc>
        </BarButton>
      )}
    </View>
  );
}

function Tiles({
  pages,
  shown,
  records,
  onShow,
}: {
  pages: readonly IdTerminal[];
  shown: IdTerminal | undefined;
  records: ReadonlyMap<IdTerminal, TerminalsTerminal>;
  onShow: (id: IdTerminal) => void;
}) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const place = shown === undefined ? 0 : pages.indexOf(shown);
  const most = Math.max(0, pages.length * sizes.target - width);
  const centered = place * sizes.target - (width - sizes.target) / 2;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={frame.tiles}
      contentOffset={{ x: Math.min(most, Math.max(0, centered)), y: 0 }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessibilityRole="tablist"
    >
      {pages.map((id) => {
        const record = records.get(id);
        const chosen = id === shown;
        const name =
          record === undefined
            ? "Shell"
            : `${terminalTitle(record)}, ${terminalState(record).label}`;

        return (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityLabel={name}
            accessibilityState={{ selected: chosen }}
            onPress={() => {
              haptic("selection");
              onShow(id);
            }}
            style={[frame.slot, chosen && { backgroundColor: theme.buttonFill }]}
          >
            <TerminalTile terminal={record} page={theme.paper} />
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function BarButton({
  label,
  disabled = false,
  onPress,
  children,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        haptic("light");
        onPress();
      }}
    >
      {children}
    </Pressable>
  );
}

function BarSymbol({ name }: { name: SFSymbol }) {
  const theme = useTheme();

  return <SymbolView name={name} size={BAR_GLYPH} weight="medium" tintColor={theme.label} />;
}

const frame = StyleSheet.create({
  dock: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.control,
    paddingHorizontal: space.gutter,
  },
  middle: { flexShrink: 1, minWidth: 0 },
  capsule: {
    flexDirection: "row",
    alignItems: "center",
    height: BAR_BUTTON,
    paddingHorizontal: (BAR_BUTTON - sizes.target) / 2,
  },
  tiles: { flexGrow: 0, flexShrink: 1, borderRadius: radii.capsule },
  slot: {
    width: sizes.target,
    height: sizes.target,
    borderRadius: sizes.target / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  spacer: { width: BAR_BUTTON },
});
