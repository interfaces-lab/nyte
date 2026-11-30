import { View } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Host } from "@expo/ui";
import { Button, HStack, Image, Menu, Text } from "@expo/ui/swift-ui";
import { buttonStyle, font, foregroundStyle, frame } from "@expo/ui/swift-ui/modifiers";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { controls, spacing, textStyles, tokens, typography, useTheme } from "../ui/theme.ts";
import { Composer } from "./composer.tsx";
import { workspaceMenu } from "./workspace-menu.ts";
import { useRegistryFolders } from "./workspace-start.tsx";

export function NewAgentScreen() {
  const theme = useTheme();
  const { connection } = useHost();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const menu = workspaceMenu(useRegistryFolders(), () => undefined);

  return (
    <html.div style={styles.screen}>
      <View style={{ flex: 1, paddingTop: headerHeight }}>
        <EmptyState
          title={menu.kind === "ready" ? (menu.label ?? "Choose a Project") : "New Agent"}
          description={`The agent runs on ${connection.name}.`}
          systemImage="bubble.left.and.text.bubble.right.fill"
        >
          {menu.kind === "ready" && menu.choices.length > 1 ? (
            <Host matchContents style={{ height: controls.touchTarget }}>
              <Menu
                label={
                  <HStack spacing={spacing.xs}>
                    <Image
                      systemName="folder.fill"
                      size={14}
                      modifiers={[foregroundStyle(theme.accent)]}
                    />
                    <Text modifiers={[font(projectFont), foregroundStyle(theme.accent)]}>
                      {menu.label === undefined ? "Choose Project" : "Change Project"}
                    </Text>
                    <Image
                      systemName="chevron.down"
                      size={10}
                      modifiers={[foregroundStyle(theme.accent)]}
                    />
                  </HStack>
                }
                modifiers={[buttonStyle("plain"), frame({ minHeight: controls.touchTarget })]}
              >
                {menu.choices.map((choice) => (
                  <Button
                    key={choice.key}
                    label={choice.label}
                    systemImage={choice.selected ? "checkmark" : undefined}
                    onPress={choice.choose}
                  />
                ))}
              </Menu>
            </Host>
          ) : menu.kind === "failed" ? (
            <html.p role="alert" style={textStyles.error}>
              {menu.message}
            </html.p>
          ) : null}
        </EmptyState>
      </View>
      <KeyboardStickyView style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
        <Composer
          target={{ kind: "new" }}
          placeholder="What should it do?"
          gutters={{ left: insets.left + spacing.gutter, right: insets.right + spacing.gutter }}
        />
      </KeyboardStickyView>
    </html.div>
  );
}

const projectFont = { size: typography.secondary.fontSize, weight: "medium" } as const;

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.canvas,
  },
});
