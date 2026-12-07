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
import { useHost } from "../computers/host-context.tsx";
import { useTailnet } from "../computers/tailnet.ts";
import { useProjects } from "../composer/projects.ts";
import { supportedThinkingLevel, THINKING_LABELS } from "../composer/thinking.ts";
import { closeSheet } from "../ui/form-sheet.tsx";
import { useTheme } from "../ui/theme.ts";
import { useDefaultModel } from "./agent-defaults.ts";
import { AgentDefaultsPage } from "./agent-defaults-screen.tsx";
import { ActiveHostStatus } from "./host-status.tsx";
import { HostsPage } from "./hosts-screen.tsx";
import { useAppearance, useTranscriptFont } from "./preferences.ts";
import { ProjectsPage } from "./projects-screen.tsx";
import { ChoicePicker, pageModifiers, TileLabel } from "./setting-rows.tsx";
import { TailscalePage } from "./tailscale-screen.tsx";

const fill = { flex: 1 } as const;

/**
 * Settings as one SwiftUI navigation stack inside the sheet: the active host and its status, the
 * defaults for new agents, the host's projects, and how the app looks. Its pages push inside the
 * sheet; Add Host, the scanner and the model picker are routes that open over it.
 */
export function SettingsScreen() {
  const theme = useTheme();
  const host = useHost().host;
  const defaultModel = useDefaultModel();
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
            <Section>
              <NavigationLink value="hosts">
                <LabeledContent
                  label={<TileLabel title={host.name} symbol="laptopcomputer" tile="blue" />}
                >
                  <ActiveHostStatus />
                </LabeledContent>
              </NavigationLink>
              <NavigationLink value="tailscale">
                <LabeledContent label={<TileLabel title="Tailscale" symbol="globe" tile="gray" />}>
                  <Text>{tailnetRowLabel(route.route ?? "builtIn", route.status)}</Text>
                </LabeledContent>
              </NavigationLink>
            </Section>
            <Section>
              <NavigationLink value="agents">
                <LabeledContent
                  label={<TileLabel title="New Agents" symbol="sparkles" tile="purple" />}
                >
                  <Text>{newAgentsLabel(defaultModel)}</Text>
                </LabeledContent>
              </NavigationLink>
              <NavigationLink value="projects">
                <LabeledContent label={<TileLabel title="Projects" symbol="folder" tile="green" />}>
                  <Text>{projects.kind === "ready" ? String(projects.available.length) : ""}</Text>
                </LabeledContent>
              </NavigationLink>
            </Section>
            <Section footer={<Text>{`Nyte ${version}`}</Text>}>
              <ChoicePicker
                label={
                  <TileLabel title="Appearance" symbol="circle.lefthalf.filled" tile="black" />
                }
                setting={appearance}
                opens="page"
              />
              <ChoicePicker
                label={<TileLabel title="Message Font" symbol="textformat" tile="orange" />}
                setting={transcriptFont}
                opens="page"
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
        <NavigationDestination value="hosts">
          <HostsPage />
        </NavigationDestination>
        <NavigationDestination value="tailscale">
          <TailscalePage />
        </NavigationDestination>
        <NavigationDestination value="agents">
          <AgentDefaultsPage />
        </NavigationDestination>
        <NavigationDestination value="projects">
          <ProjectsPage />
        </NavigationDestination>
      </NavigationStack>
    </Host>
  );
}

function newAgentsLabel({ defaults, model, label }: ReturnType<typeof useDefaultModel>): string {
  if (model === undefined) return label;

  return `${label} · ${THINKING_LABELS[supportedThinkingLevel(model, defaults.thinking)]}`;
}
