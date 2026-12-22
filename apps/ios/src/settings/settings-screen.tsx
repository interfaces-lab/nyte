import Constants from "expo-constants";
import {
  Button,
  Form,
  Host,
  Image,
  LabeledContent,
  NavigationDestination,
  NavigationLink,
  NavigationStack,
  Section,
  Text,
  Toolbar,
  ToolbarItem,
} from "@expo/ui/swift-ui";
import { refreshable } from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { useSettingsFeed } from "@nyte-ai/sdk/react";
import { tailnetRowLabel } from "../computers/connect-copy.ts";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { useTailnet } from "../computers/tailnet.ts";
import { openInInbox } from "../inbox/inbox-tab-navigation.ts";
import { useProjects } from "../inbox/server-feeds.tsx";
import { useModels } from "../composer/remote-models.ts";
import { closeSheet, firstSectionMargin, formModifiers } from "../ui/form-sheet.tsx";
import { iconSizes, useTheme } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import type { TileTint } from "../ui/theme.ts";
import { HostsSection } from "./hosts-screen.tsx";
import { listingLabel, providerModels } from "./model-listing.ts";
import { ModelsPage } from "./models-page.tsx";
import { useAppearance, useDelivery, useHomeBar, useTranscriptFont } from "./preferences.ts";
import { ProjectsPage } from "./projects-screen.tsx";
import { ServerSettingsPage } from "./server-settings-page.tsx";
import { NOTIFICATIONS_PAGE, pageSummary, settingPages } from "./server-settings.ts";
import type { SettingsPage } from "./server-settings.ts";
import { ChoicePicker, TileLabel } from "./setting-rows.tsx";
import { SubscriptionSections, useSubscriptions } from "./subscriptions-section.tsx";
import { TailscalePage } from "./tailscale-screen.tsx";

const fill = { flex: 1 } as const;

const DELIVERY_FOOTER = "Steer adjusts the current response. Queue waits until the agent finishes.";

export function SettingsScreen() {
  const theme = useTheme();
  const projects = useProjects();
  const appearance = useAppearance();
  const homeBar = useHomeBar();
  const delivery = useDelivery();
  const transcriptFont = useTranscriptFont();
  const route = useTailnet();
  const version = Constants.expoConfig?.version ?? "0.0.0";
  const server = useServerPages();
  const { connection } = useHost();
  const subscriptions = useSubscriptions();
  const refresh = refreshable(async () => {
    await connection
      .call("models.refresh", {})
      .catch((cause: unknown) => toast.error("Couldn’t refresh usage", describeError(cause)));
  });

  return (
    <Host style={fill}>
      <NavigationStack>
        <Toolbar>
          <Form modifiers={[...formModifiers("Settings", theme), refresh]}>
            <SubscriptionSections accounts={subscriptions} />
            <Section modifiers={subscriptions.length === 0 ? [firstSectionMargin] : []}>
              <Button onPress={() => openInInbox("/spending")}>
                <LabeledContent
                  label={<TileLabel title="Spending" symbol="chart.bar.fill" tile="green" />}
                >
                  <Image
                    systemName="chevron.right"
                    size={iconSizes.chevron}
                    color={theme.tertiaryLabel}
                  />
                </LabeledContent>
              </Button>
            </Section>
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
            <Section footer={<Text>{DELIVERY_FOOTER}</Text>}>
              <ChoicePicker
                label={<TileLabel title="While Working" symbol="arrow.turn.up.right" tile="teal" />}
                setting={delivery}
              />
            </Section>
            <ServerSection server={server} />
            <Section title="Display" footer={<Text>{`Nyte ${version}`}</Text>}>
              <ChoicePicker
                label={
                  <TileLabel title="Appearance" symbol="circle.lefthalf.filled" tile="black" />
                }
                setting={appearance}
              />
              <ChoicePicker
                label={<TileLabel title="Home Bar" symbol="dock.rectangle" tile="blue" />}
                setting={homeBar}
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
        <NavigationDestination value="models">
          <ModelsPage />
        </NavigationDestination>
        {server.pages.map((page) => (
          <NavigationDestination key={page.title} value={pageValue(page)}>
            <ServerSettingsPage page={page} />
          </NavigationDestination>
        ))}
      </NavigationStack>
    </Host>
  );
}

interface ServerPages {
  readonly host: string;
  readonly pages: readonly SettingsPage[];
  readonly problem: string | undefined;
}

function useServerPages(): ServerPages {
  const { host, connection } = useHost();
  const feed = useSettingsFeed(connection);
  const pages = feed.status === "ready" ? settingPages(feed.data.settings) : [];

  return {
    host: host.name,
    pages: [
      ...pages.filter((page) => page.title === NOTIFICATIONS_PAGE),
      ...pages.filter((page) => page.title !== NOTIFICATIONS_PAGE),
    ],
    problem: feed.status === "error" ? feed.message : undefined,
  };
}

function ServerSection({ server }: { server: ServerPages }) {
  const models = useModels();
  const providers = models.kind === "ready" ? providerModels(models.catalog) : [];

  return (
    <Section
      title={`On ${server.host}`}
      footer={
        server.problem === undefined ? undefined : (
          <Text>{`Can’t load the settings: ${server.problem}`}</Text>
        )
      }
    >
      <NavigationLink value="models">
        <LabeledContent label={<TileLabel title="Models" symbol="cube.fill" tile="orange" />}>
          <Text>{models.kind === "ready" ? listingLabel(providers) : ""}</Text>
        </LabeledContent>
      </NavigationLink>
      {server.pages.map((page) => {
        const look = pageLook(page.title);

        return (
          <NavigationLink key={page.title} value={pageValue(page)}>
            <LabeledContent
              label={<TileLabel title={page.title} symbol={look.symbol} tile={look.tile} />}
            >
              <Text>{pageSummary(page)}</Text>
            </LabeledContent>
          </NavigationLink>
        );
      })}
    </Section>
  );
}

function pageValue(page: SettingsPage): string {
  return `page:${page.title}`;
}

interface PageLook {
  readonly symbol: SFSymbol;
  readonly tile: TileTint;
}

const PAGE_LOOKS: ReadonlyMap<string, PageLook> = new Map([
  [NOTIFICATIONS_PAGE, { symbol: "bell.badge.fill", tile: "red" }],
  ["Agents", { symbol: "cpu", tile: "indigo" }],
  ["Storage", { symbol: "internaldrive.fill", tile: "gray" }],
  ["General", { symbol: "gearshape.fill", tile: "gray" }],
]);

function pageLook(title: string): PageLook {
  return PAGE_LOOKS.get(title) ?? { symbol: "puzzlepiece.extension.fill", tile: "gray" };
}
