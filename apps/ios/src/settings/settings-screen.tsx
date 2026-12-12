import Constants from "expo-constants";
import {
  Button,
  Form,
  Host,
  LabeledContent,
  NavigationDestination,
  NavigationLink,
  NavigationStack,
  Section,
  Text,
  Toolbar,
  ToolbarItem,
} from "@expo/ui/swift-ui";
import { tailnetRowLabel } from "../computers/connect-copy.ts";
import { useTailnet } from "../computers/tailnet.ts";
import { useProjects } from "../composer/projects.ts";
import { closeSheet } from "../ui/form-sheet.tsx";
import { useTheme } from "../ui/theme.ts";
import { AgentDefaultsSection } from "./agent-defaults-screen.tsx";
import { HostsSection } from "./hosts-screen.tsx";
import { useAppearance, useTranscriptFont } from "./preferences.ts";
import { ProjectsPage } from "./projects-screen.tsx";
import { ChoicePicker, pageModifiers, TileLabel } from "./setting-rows.tsx";
import { TailscalePage } from "./tailscale-screen.tsx";

const fill = { flex: 1 } as const;

/** Settings owns one form and a single level of details. Each preference is edited in place. */
export function SettingsScreen() {
  const theme = useTheme();
  const projects = useProjects();
  const appearance = useAppearance();
  const transcriptFont = useTranscriptFont();
  const route = useTailnet();
  const version = Constants.expoConfig?.version ?? "0.0.0";

  return (
    <Host style={fill}>
      <NavigationStack>
        <Toolbar>
          <Form modifiers={pageModifiers("Settings", theme)}>
            <HostsSection />
            <Section>
              <NavigationLink value="tailscale">
                <LabeledContent label={<TileLabel title="Tailscale" symbol="globe" tile="gray" />}>
                  <Text>{tailnetRowLabel(route.route ?? "builtIn", route.status)}</Text>
                </LabeledContent>
              </NavigationLink>
              <NavigationLink value="projects">
                <LabeledContent
                  label={<TileLabel title="Folders" symbol="folder.fill" tile="blue" />}
                >
                  <Text>{projects.kind === "ready" ? String(projects.all.length) : ""}</Text>
                </LabeledContent>
              </NavigationLink>
            </Section>
            <AgentDefaultsSection />
            <Section title="Display" footer={<Text>{`Nyte ${version}`}</Text>}>
              <ChoicePicker
                label={
                  <TileLabel title="Appearance" symbol="circle.lefthalf.filled" tile="black" />
                }
                setting={appearance}
              />
              <ChoicePicker
                label={<TileLabel title="Message Font" symbol="textformat" tile="indigo" />}
                setting={transcriptFont}
              />
            </Section>
          </Form>
          <Toolbar.Content>
            <ToolbarItem placement="topBarTrailing">
              {/* oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role */}
              <Button role="close" onPress={closeSheet} />
            </ToolbarItem>
          </Toolbar.Content>
        </Toolbar>
        <NavigationDestination value="tailscale">
          <TailscalePage />
        </NavigationDestination>
        <NavigationDestination value="projects">
          <ProjectsPage projects={projects} />
        </NavigationDestination>
      </NavigationStack>
    </Host>
  );
}
