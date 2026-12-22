import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { GlassDisc, GlassSurface } from "../ui/glass.tsx";
import { haptic } from "../ui/haptics.ts";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { BAR_BUTTON, BAR_GAP, useComposerFold } from "./composer-fold.tsx";

export function homeBarReserve(safeBottom: number): number {
  return BAR_BUTTON + homeBarMargin(safeBottom);
}

function homeBarMargin(safeBottom: number): number {
  return Math.max(space.control, safeBottom - space.control);
}

export function HomeBar({
  width,
  onSettings,
  onSearch,
}: {
  width: number;
  onSettings: () => void;
  onSearch: () => void;
}) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const fold = useComposerFold();

  if (fold === undefined) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[frame.dock, { paddingBottom: homeBarMargin(insets.bottom) }]}
    >
      {fold.folded ? (
        <View
          pointerEvents="none"
          style={[
            frame.fade,
            {
              backgroundImage: `linear-gradient(180deg, ${theme.paper}00 0%, ${theme.paper}D9 55%, ${theme.paper} 100%)`,
            },
          ]}
        />
      ) : null}
      <View pointerEvents="box-none" style={[frame.row, { width }]}>
        <BarButton label="Settings" symbol="gearshape" onPress={onSettings} />
        <BarButton label="Search" symbol="magnifyingglass" onPress={onSearch} />
        <View pointerEvents="none" style={frame.spacer} />
        {!fold.folded ? null : fold.width === BAR_BUTTON ? (
          <BarButton label="New chat" symbol="square.and.pencil" onPress={fold.compose} />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New chat"
            onPress={() => {
              haptic("light");
              fold.compose();
            }}
            style={{ width: fold.width }}
          >
            <GlassSurface variant="compact">
              <View style={frame.field}>
                <html.span style={[textStyles.content, textTones.secondaryLabel, styles.prompt]}>
                  Ask an agent…
                </html.span>
                <SymbolView
                  name="square.and.pencil"
                  size={iconSizes.row}
                  weight="medium"
                  tintColor={theme.label}
                />
              </View>
            </GlassSurface>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function BarButton({
  label,
  symbol,
  onPress,
}: {
  label: string;
  symbol: SFSymbol;
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        haptic("light");
        onPress();
      }}
    >
      <GlassDisc diameter={BAR_BUTTON}>
        <SymbolView
          name={symbol}
          size={iconSizes.navigation}
          weight="medium"
          tintColor={theme.label}
        />
      </GlassDisc>
    </Pressable>
  );
}

const frame = StyleSheet.create({
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", zIndex: 2 },
  fade: { position: "absolute", left: 0, right: 0, bottom: 0, top: -space.section },
  row: { flexDirection: "row", alignItems: "center", gap: BAR_GAP },
  spacer: { flexGrow: 1 },
  field: {
    flexDirection: "row",
    alignItems: "center",
    height: BAR_BUTTON,
    paddingHorizontal: space.gutter,
  },
});

const styles = css.create({ prompt: { flexGrow: 1, textAlign: "start" } });
