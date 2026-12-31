import { useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";
import { Host } from "@expo/ui";
import { Button, HStack, Menu, Spacer } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  frame as swiftFrame,
  menuOrder,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { SymbolView } from "expo-symbols";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { GlassDisc, GlassSurface } from "../ui/glass.tsx";
import { haptic } from "../ui/haptics.ts";
import { sizes, space, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { BAR_BUTTON, BAR_INSET, useComposerFold } from "./composer-fold.tsx";
import type { NamedFolder } from "./folder-groups.ts";
import type { HomeBarScroll } from "./home-bar-scroll.ts";

const GLYPH = {
  gearshape: 28,
  magnifyingglass: 26,
  "line.3.horizontal.decrease": 27,
  eye: 34,
  "eye.fill": 34,
  "square.and.pencil": 27,
} as const;

/** Reserves the same space whether the middle controls are visible or tucked away. */
export function homeBarReserve(safeBottom: number): number {
  return BAR_BUTTON + homeBarMargin(safeBottom);
}

/** Keeps the bottom controls clear of the home indicator. */
export function homeBarMargin(safeBottom: number): number {
  return Math.max(space.control, safeBottom - space.control);
}

/** Keeps Settings and New chat in place while the middle tools follow the list. */
export function HomeBar({
  scroll,
  width,
  folders,
  folder,
  active,
  plain,
  onFolder,
  onActive,
  onSettings,
  onSearch,
}: {
  scroll: HomeBarScroll;
  width: number;
  folders: readonly NamedFolder[];
  folder: IdWorkspace | undefined;
  active: boolean;
  plain: boolean;
  onFolder: (folder: IdWorkspace | undefined) => void;
  onActive: (active: boolean) => void;
  onSettings: () => void;
  onSearch: () => void;
}) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const fold = useComposerFold();
  const compact = useSyncExternalStore(scroll.subscribe, scroll.compact);
  const reduced = useReducedMotion();
  const [voiceOver, setVoiceOver] = useState(false);

  useMountEffect(() => {
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setVoiceOver);
    void AccessibilityInfo.isScreenReaderEnabled().then(setVoiceOver);
    return () => subscription.remove();
  });

  if (fold === undefined) return null;
  const hidden = compact && fold.folded && !voiceOver;

  return (
    <View
      pointerEvents="box-none"
      style={[frame.dock, { paddingBottom: homeBarMargin(insets.bottom) }]}
    >
      <View pointerEvents="box-none" style={[frame.row, { width: width - BAR_INSET * 2 }]}>
        <BarButton label="Settings" onPress={onSettings}>
          <GlassDisc diameter={BAR_BUTTON}>
            <BarSymbol name="gearshape" tint={theme.label} />
          </GlassDisc>
        </BarButton>
        <View pointerEvents="none" style={frame.spacer} />
        <Animated.View
          pointerEvents={hidden ? "none" : "auto"}
          accessibilityElementsHidden={hidden}
          importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
          style={{
            transform: [
              { translateY: hidden ? homeBarReserve(insets.bottom) + space.turn : 0 },
              { scale: hidden ? 0.94 : 1 },
            ],
            transitionProperty: "transform",
            transitionDuration: reduced ? 0 : hidden ? 190 : 240,
            transitionTimingFunction: "ease-out",
          }}
        >
          <GlassSurface variant="compact">
            <View style={frame.group}>
              <BarButton label="Search" onPress={onSearch}>
                <View style={frame.slot}>
                  <BarSymbol name="magnifyingglass" tint={theme.label} />
                </View>
              </BarButton>
              <FolderFilter folders={folders} folder={folder} onFolder={onFolder} />
              <BarButton label="Chats by need" selected={active} onPress={() => onActive(!active)}>
                <View style={frame.slot}>
                  <BarSymbol
                    name={active ? "eye.fill" : "eye"}
                    tint={active ? theme.link : theme.label}
                  />
                </View>
              </BarButton>
            </View>
          </GlassSurface>
        </Animated.View>
        {fold.folded ? (
          <BarButton label="New chat" onPress={fold.compose}>
            <GlassDisc diameter={BAR_BUTTON} prominent={!plain}>
              <BarSymbol name="square.and.pencil" tint={plain ? theme.label : theme.inkOnAccent} />
            </GlassDisc>
          </BarButton>
        ) : (
          <View pointerEvents="none" style={frame.placeholder} />
        )}
      </View>
    </View>
  );
}

function FolderFilter({
  folders,
  folder,
  onFolder,
}: {
  folders: readonly NamedFolder[];
  folder: IdWorkspace | undefined;
  onFolder: (folder: IdWorkspace | undefined) => void;
}) {
  const theme = useTheme();
  const chosen = folders.find((candidate) => candidate.id === folder);

  return (
    <View style={frame.slot}>
      <BarSymbol
        name="line.3.horizontal.decrease"
        tint={chosen === undefined ? theme.label : theme.link}
      />
      <Host style={StyleSheet.absoluteFill} ignoreSafeArea="all">
        <Menu
          label={
            <HStack
              modifiers={[
                swiftFrame({ maxWidth: Infinity, maxHeight: Infinity }),
                contentShape(shapes.rectangle()),
              ]}
            >
              <Spacer />
            </HStack>
          }
          modifiers={[
            buttonStyle("plain"),
            menuOrder("fixed"),
            accessibilityLabel(`Filter chats, ${chosen?.name ?? "All Folders"}`),
          ]}
        >
          <Button
            label="All Folders"
            systemImage={chosen === undefined ? "checkmark" : undefined}
            onPress={() => onFolder(undefined)}
          />
          {folders.map((candidate) => (
            <Button
              key={candidate.id}
              label={candidate.name}
              systemImage={candidate.id === chosen?.id ? "checkmark" : undefined}
              onPress={() => onFolder(candidate.id)}
            />
          ))}
        </Menu>
      </Host>
    </View>
  );
}

function BarButton({
  label,
  selected,
  onPress,
  children,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={() => {
        haptic("light");
        onPress();
      }}
    >
      {children}
    </Pressable>
  );
}

function BarSymbol({ name, tint }: { name: keyof typeof GLYPH; tint: string }) {
  return <SymbolView name={name} size={GLYPH[name]} weight="medium" tintColor={tint} />;
}

const frame = StyleSheet.create({
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", zIndex: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space.slot },
  spacer: { flexGrow: 1 },
  group: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.control },
  slot: {
    width: sizes.target,
    height: BAR_BUTTON,
    alignItems: "center",
    justifyContent: "center",
  },
  placeholder: { width: BAR_BUTTON, height: BAR_BUTTON },
});
