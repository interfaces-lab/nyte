import { View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { Host } from "@expo/ui";
import { Button, HStack, Image, Menu, Text } from "@expo/ui/swift-ui";
import { buttonStyle, font, foregroundStyle, frame } from "@expo/ui/swift-ui/modifiers";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { Inset } from "../ui/layout.tsx";
import { tokens, useTheme, space, sizes, iconSizes, textStyles, textTones } from "../ui/theme.ts";
import { Composer } from "./composer.tsx";
import { workspaceMenu } from "./workspace-menu.ts";
import type { WorkspaceMenu } from "./workspace-menu.ts";
import { useRegistryFolders } from "./workspace-start.tsx";

export function NewAgentScreen() {
  const host = useHost().host;
  const headerHeight = useHeaderHeight();
  const menu = workspaceMenu(useRegistryFolders(), () => undefined);
  const focused = useIsFocused();
  useKeyCommand("back", focused ? () => router.back() : undefined);

  return (
    <html.div style={styles.screen}>
      <View style={{ flex: 1, paddingTop: headerHeight }}>
        <Unavailable
          title={`New agent on ${host.name}`}
          description="Choose a project, then describe the task."
          systemImage="bubble.left.and.text.bubble.right.fill"
        />
      </View>
      <KeyboardStickyView style={sticky}>
        <ProjectPicker menu={menu} />
        <Composer target={{ kind: "new" }} placeholder="What should it do?" />
      </KeyboardStickyView>
    </html.div>
  );
}

function ProjectPicker({ menu }: { menu: WorkspaceMenu }) {
  const theme = useTheme();

  if (menu.kind === "loading") return null;

  if (menu.kind === "failed") {
    return (
      <Inset start="sheet" end="sheet">
        <html.p role="alert" style={[textStyles.meta, textTones.errorInk, styles.picker]}>
          {menu.message}
        </html.p>
      </Inset>
    );
  }

  if (menu.choices.length === 0) return null;

  const chosen = menu.label !== undefined;

  return (
    <Inset start="sheet" end="sheet" align="start">
      <html.div style={styles.picker}>
        <Host matchContents style={{ height: sizes.target }}>
          <Menu
            label={
              <HStack spacing={space.control}>
                <Image
                  systemName="folder.fill"
                  size={iconSizes.status}
                  modifiers={[foregroundStyle(theme.link)]}
                />
                <Text
                  modifiers={[
                    font({ textStyle: "body", weight: "semibold" }),
                    foregroundStyle(chosen ? theme.label : theme.link),
                  ]}
                >
                  {menu.label ?? "Choose Project"}
                </Text>
                <Image
                  systemName="chevron.down"
                  size={iconSizes.chevron}
                  modifiers={[foregroundStyle(chosen ? theme.secondaryLabel : theme.link)]}
                />
              </HStack>
            }
            modifiers={[buttonStyle("plain"), frame({ minHeight: sizes.target })]}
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
      </html.div>
    </Inset>
  );
}

const sticky = { position: "absolute", bottom: 0, width: "100%" } as const;

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.paper,
  },
  picker: { margin: 0, paddingBlock: space.control, textAlign: "start" },
});
