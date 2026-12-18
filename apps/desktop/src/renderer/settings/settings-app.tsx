import type { Connection } from "@nyte-ai/sdk/connect";
import { useModelsFeed, useSettingsFeed, useWorkspacesFeed } from "@nyte-ai/sdk/react";
import { toModelCatalog } from "@nyte-ai/sdk/view";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { Type } from "typebox";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { persisted, usePersisted } from "../lib/persisted.ts";
import { useRevealHold } from "../lib/window-reveal.tsx";
import { cardSurface } from "../shell/pane-chrome.tsx";
import { SidebarHead } from "../shell/titlebar.tsx";
import { shell } from "../theme/schema.stylex.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { SettingsNavigation } from "./navigation.tsx";
import { SETTINGS_PAGES } from "./pages.tsx";
import type { PageContext, SettingsPageInfo } from "./pages.tsx";
import { placeSettings } from "./placement.ts";
import type { PlacedSettings } from "./placement.ts";
import { PluginGroups } from "./server-settings.tsx";
import { settingsStyles as page } from "./settings.stylex.ts";
import {
  namesCustomSection,
  readCustomSection,
  readOpenSection,
  settingsNavigation,
  shownPage,
} from "./sections.ts";
import type { NavigationEntry } from "./sections.ts";

/** The page the Settings window shows, kept for the next time it opens. */
export const settingsPage = persisted("nyte.desktop.settings.page.v1", Type.String(), "");

const SIDEBAR_WIDTH = 222;

const styles = create({
  window: {
    position: "relative",
    display: "flex",
    width: "100%",
    height: "100%",
    backgroundColor: role.windowWash,
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
    color: role.contentPrimary,
    fontFamily: type.fontSans,
  },
  dragBand: {
    position: "absolute",
    insetBlockStart: 0,
    insetInline: 0,
    height: shell.cardInset,
    WebkitAppRegion: "drag",
  },
  sidebar: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    width: SIDEBAR_WIDTH,
    minHeight: 0,
    paddingInline: shell.cardInset,
  },
  card: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    marginBlock: shell.cardInset,
    marginInlineEnd: shell.cardInset,
    overflow: "clip",
  },
  cardDrag: {
    position: "absolute",
    insetBlockStart: 0,
    insetInline: 0,
    height: shell.headerHeight,
    WebkitAppRegion: "drag",
  },
  titleRow: { alignItems: "flex-end" },
  heading: { display: "flex", flexDirection: "column", gap: space.s1, minWidth: 0 },
  scope: {
    margin: 0,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    textWrap: "pretty",
  },
});

function SettingsPage({
  entry,
  placed,
  context,
}: {
  readonly entry: NavigationEntry;
  readonly placed: PlacedSettings;
  readonly context: PageContext;
}): ReactElement {
  const app: SettingsPageInfo | undefined = namesCustomSection(entry.to)
    ? undefined
    : SETTINGS_PAGES[entry.to];
  const groups = namesCustomSection(entry.to)
    ? placed.custom.get(readCustomSection(entry.to))
    : placed.preset.get(entry.to);

  return (
    <div data-nyte-scrollport="balanced" {...props(page.content)}>
      <div {...props(page.contentInner)}>
        <div {...props(page.titleRow, styles.titleRow)}>
          <div {...props(styles.heading)}>
            <h1 {...props(settingsPatterns.pageTitle)}>{entry.title}</h1>
            <p {...props(styles.scope)}>{entry.scope}</p>
          </div>
          {app?.Actions?.()}
        </div>
        {app?.View(context)}
        <PluginGroups connection={context.connection} groups={groups ?? []} />
      </div>
    </div>
  );
}

/**
 * The Settings window both apps share: its sidebar of pages in three groups, This Mac, All
 * Devices and Server, and the page picked in a card beside it.
 */
export function SettingsApp({ connection }: { readonly connection: Connection }): ReactElement {
  const kept = usePersisted(settingsPage);
  const settingsFeed = useSettingsFeed(connection);
  const modelsFeed = useModelsFeed(connection);
  const workspacesFeed = useWorkspacesFeed(connection);

  useRevealHold(settingsFeed.status === "loading");

  useMountEffect(() =>
    getShellBridge().onSettingsPage((page) => {
      const asked = readOpenSection(page);

      if (asked !== undefined) settingsPage.set(asked);
    }),
  );

  const placed = placeSettings(settingsFeed.status === "ready" ? settingsFeed.data.settings : []);
  const navigation = settingsNavigation(
    placed.custom,
    settingsFeed.status === "ready" ? settingsFeed.data.sections : [],
  );
  const entry = shownPage(navigation, kept, settingsFeed.status !== "loading");
  const modelsView = modelsFeed.status === "ready" ? modelsFeed.data : undefined;

  const context: PageContext = {
    connection,
    modelsView,
    catalog: modelsView === undefined ? undefined : toModelCatalog(modelsView),
    catalogError: modelsFeed.status === "error" ? modelsFeed.message : undefined,
    workspaces: workspacesFeed.status === "ready" ? workspacesFeed.data.workspaces : [],
  };

  return (
    <TooltipProvider>
      <ToastProvider>
        <div {...props(styles.window)}>
          <div aria-hidden {...props(styles.dragBand)} />
          <aside {...props(styles.sidebar)}>
            <SidebarHead open width={SIDEBAR_WIDTH} />
            <SettingsNavigation
              section={entry?.to ?? readOpenSection(kept)}
              navigation={navigation}
              onSection={(section) => settingsPage.set(section)}
            />
          </aside>
          <main {...props(cardSurface, styles.card)}>
            <div aria-hidden {...props(styles.cardDrag)} />
            {entry !== undefined && (
              <SettingsPage key={entry.to} entry={entry} placed={placed} context={context} />
            )}
          </main>
          <ToastStack />
        </div>
      </ToastProvider>
    </TooltipProvider>
  );
}
