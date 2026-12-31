import type { Connection } from "@nyte-ai/sdk/connect";
import { useModelsFeed, useSettingsFeed, useWorkspacesFeed } from "@nyte-ai/sdk/react";
import { toModelCatalog } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { ControlScope } from "@nyte-ai/ui/control-scope";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { gap, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Type } from "typebox";
import { shownHost } from "../lib/hosts-bridge.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { persisted, usePersisted } from "../lib/persisted.ts";
import { useWindowActive } from "../lib/window-active.ts";
import { titlebarStyles } from "../chrome/titlebar.stylex.ts";
import { SidebarHead } from "../chrome/titlebar.tsx";
import { WindowShell } from "../chrome/window-shell.tsx";
import { MenuAbout } from "../chrome/menu-about.tsx";
import { shell } from "../theme/schema.stylex.ts";
import { mcpNeedsAttention } from "./mcp-server-list.tsx";
import { useMcpServers } from "./mcp-servers.tsx";
import { SettingsNavigation } from "./navigation.tsx";
import { SETTINGS_PAGES } from "./pages.tsx";
import type { PageContext, SettingsPageInfo } from "./pages.tsx";
import { placeSettings } from "./placement.ts";
import type { SettingsGroup } from "./placement.ts";
import { NO_HISTORY, step, visit } from "./page-history.ts";
import { ServerSettingGroups } from "./server-settings.tsx";
import { useUsage } from "./usage-settings.tsx";
import { serverThere, useServerState } from "./server-state.ts";
import { ServerWait } from "./server-wait.tsx";
import { settingsStyles as page } from "./settings.stylex.ts";
import { readOpenSection, sectionPage, settingsNavigation, shownPage } from "./sections.ts";
import type { NavigationEntry, SettingsSection } from "./sections.ts";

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
    userSelect: "none",
  },
  sidebar: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    width: SIDEBAR_WIDTH,
    minHeight: 0,
    paddingInline: shell.titlebarInset,
  },
  content: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    backgroundColor: role.surfaceMaterial,
  },
  titlebar: {
    display: "flex",
    alignItems: "center",
    gap: space.s3,
    flexShrink: 0,
    height: `calc(${shell.titlebarInset} + ${shell.headerHeight})`,
    paddingInline: space.s3,
    WebkitAppRegion: "drag",
  },
  steps: {
    display: "inline-flex",
    flexShrink: 0,
    padding: space.s0_5,
    borderRadius: radius.pill,
    backgroundColor: role.fillTertiary,
    WebkitAppRegion: "no-drag",
  },
  title: { flex: 1, minWidth: 0, margin: 0, fontWeight: type.weightSemibold },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: gap.controls,
    flexShrink: 0,
    WebkitAppRegion: "no-drag",
  },
  inner: { paddingBlockStart: space.s2 },
  scope: {
    margin: 0,
    paddingInline: space.s1,
    color: role.contentSecondary,
    textWrap: "pretty",
  },
});

function PageBar({
  title,
  actions,
  canBack,
  canForward,
  mac,
  onStep,
}: {
  readonly title: string | undefined;
  readonly actions: ReactNode;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly mac: boolean;
  readonly onStep: (direction: "back" | "forward") => void;
}): ReactElement {
  return (
    <header {...props(styles.titlebar)}>
      <span role="group" aria-label="History" {...props(styles.steps)}>
        <Button
          iconOnly
          icon="chevron-left"
          aria-label="Back"
          aria-keyshortcuts={mac ? "Meta+[" : "Alt+ArrowLeft"}
          disabled={!canBack}
          onClick={() => onStep("back")}
        />
        <Button
          iconOnly
          icon="chevron-right"
          aria-label="Forward"
          aria-keyshortcuts={mac ? "Meta+]" : "Alt+ArrowRight"}
          disabled={!canForward}
          onClick={() => onStep("forward")}
        />
      </span>
      <h1 {...props(text.lg, truncate, styles.title)}>{title}</h1>
      {actions !== undefined && <div {...props(styles.actions)}>{actions}</div>}
    </header>
  );
}

function SettingsPage({
  entry,
  groups,
  context,
  blank,
}: {
  readonly entry: NavigationEntry;
  readonly groups: readonly SettingsGroup[];
  readonly context: PageContext;
  readonly blank: boolean;
}): ReactElement {
  const app: SettingsPageInfo = SETTINGS_PAGES[entry.to];

  return (
    <div data-nyte-scrollport="balanced" {...props(page.content)}>
      <div {...props(page.contentInner, styles.inner)}>
        {entry.scope !== undefined && <p {...props(text.base, styles.scope)}>{entry.scope}</p>}
        {blank ? context.wait : app.View(context)}
        {!blank && (
          <ServerSettingGroups
            connection={context.connection}
            groups={groups}
            titled={entry.to === "extensions"}
          />
        )}
      </div>
    </div>
  );
}

export function SettingsApp({ connection }: { readonly connection: Connection }): ReactElement {
  const kept = usePersisted(settingsPage);
  const settingsFeed = useSettingsFeed(connection);
  const modelsFeed = useModelsFeed(connection);
  const workspacesFeed = useWorkspacesFeed(connection);
  const usage = useUsage(connection);
  const mcp = useMcpServers(connection);

  const mac = getShellBridge().platform === "darwin";
  const active = useWindowActive();
  const [history, setHistory] = useState(NO_HISTORY);

  const server = useServerState(connection);
  const settings = settingsFeed.status === "ready" ? settingsFeed.data.settings : [];
  const placed = placeSettings(settings);
  const host = shownHost();
  const navigation = settingsNavigation(placed).filter(
    ({ name }) => host === null || name !== "this-mac",
  );
  const entry = shownPage(navigation, kept, settingsFeed.status !== "loading");
  const modelsView = modelsFeed.status === "ready" ? modelsFeed.data : undefined;
  const asked = readOpenSection(kept);
  const shown = entry?.to ?? (asked === undefined ? undefined : sectionPage(asked));
  const pageInfo: SettingsPageInfo | undefined =
    entry === undefined ? undefined : SETTINGS_PAGES[entry.to];

  const windowTitle = entry === undefined ? "Settings" : `${entry.title} — Settings`;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- The window title is an OS surface outside React.
  useEffect(() => getShellBridge().setWindowTitle(windowTitle), [windowTitle]);

  const open = (to: SettingsSection): void => {
    setHistory((last) => visit(last, shown, to));
    settingsPage.set(to);
  };

  const walk = (direction: "back" | "forward"): void => {
    const next = step(history, shown, direction);

    if (next === undefined) return;
    setHistory(next.history);
    settingsPage.set(next.to);
  };

  const onAskedPage = useEffectEvent((page?: string) => {
    const opened = readOpenSection(page);

    if (opened !== undefined) {
      setHistory((last) => visit(last, shown, sectionPage(opened)));
      settingsPage.set(opened);
    }
  });

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const back = mac ? "[" : "ArrowLeft";
    const forward = mac ? "]" : "ArrowRight";

    if (!(mac ? event.metaKey : event.altKey) || (event.key !== back && event.key !== forward)) {
      return;
    }
    event.preventDefault();
    walk(event.key === back ? "back" : "forward");
  });

  useMountEffect(() => getShellBridge().onSettingsOpen((page) => onAskedPage(page)));

  useMountEffect(() => {
    const listener = (event: KeyboardEvent): void => onKeyDown(event);

    window.addEventListener("keydown", listener);

    return () => window.removeEventListener("keydown", listener);
  });

  const needs = [
    ...(shown === "chats" || shown === "notifications" || shown === "models" ? [settingsFeed] : []),
    ...(shown === "models" ? [modelsFeed] : []),
  ];

  const context: PageContext = {
    connection,
    server,
    settings,
    usage,
    mcp,
    modelsView,
    catalog: modelsView === undefined ? undefined : toModelCatalog(modelsView),
    catalogError: modelsFeed.status === "error" ? modelsFeed.message : undefined,
    workspaces: workspacesFeed.status === "ready" ? workspacesFeed.data.workspaces : [],
    wait: (
      <ServerWait
        server={server}
        failure={settingsFeed.status === "error" ? settingsFeed.message : undefined}
        onServer={() => open("server")}
      />
    ),
  };

  return (
    <TooltipProvider>
      <ToastProvider>
        <WindowShell xstyle={styles.window}>
          <ControlScope shape="pill" size="md">
            <aside {...props(styles.sidebar, !active && titlebarStyles.windowInactive)}>
              <SidebarHead open width={SIDEBAR_WIDTH} />
              <SettingsNavigation
                section={shown}
                navigation={navigation}
                serverStatus={server.status}
                attention={
                  mcp.feed.status === "ready" && mcp.feed.data.servers.some(mcpNeedsAttention)
                    ? ["mcp"]
                    : []
                }
                onSection={open}
              />
            </aside>
            <main {...props(styles.content, hairline.inlineStart)}>
              <PageBar
                title={
                  entry === undefined || host === null
                    ? entry?.title
                    : `${entry.title} on ${host.name}`
                }
                actions={pageInfo?.Actions?.()}
                canBack={history.back.length > 0}
                canForward={history.forward.length > 0}
                mac={mac}
                onStep={walk}
              />
              {entry !== undefined && (
                <SettingsPage
                  key={entry.to}
                  entry={entry}
                  groups={
                    entry.to === "server" && !serverThere(server.status)
                      ? []
                      : (placed.get(entry.to) ?? [])
                  }
                  context={context}
                  blank={
                    needs.some((feed) => feed.status === "loading") ||
                    (needs.length > 0 && settingsFeed.status === "error")
                  }
                />
              )}
            </main>
            <MenuAbout />
            <ToastStack />
          </ControlScope>
        </WindowShell>
      </ToastProvider>
    </TooltipProvider>
  );
}
