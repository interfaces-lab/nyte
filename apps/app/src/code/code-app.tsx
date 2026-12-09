import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { titlebarStyles } from "../shell/titlebar.stylex.ts";
import { shell, sidebar } from "../theme/schema.stylex.ts";
import { CodeEditor } from "./editor.tsx";
import { Explorer } from "./explorer.tsx";
import { codeCatalog } from "./settings/catalog.ts";
import type { CodeSettings } from "./settings/device.ts";
import { SettingsScopeContext } from "./settings/server-views.tsx";
import { SettingsContent, SettingsNavigation } from "./settings/settings-panel.tsx";
import type { SettingsPlace } from "./settings/settings-panel.tsx";

function stateText(state: ConnectionState): string {
  switch (state.kind) {
    case "connecting":
      return "Connecting to the Nyte server…";
    case "open":
      return state.sameSchema
        ? `Nyte server ${state.server.version}`
        : `Nyte server ${state.server.version} runs another version of the API`;
    case "away":
      return `The Nyte server is away: ${state.reason}`;
    case "refused":
      return state.message;
    case "closed":
      return "Closed";
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
  }
}

/** Nyte Code's window, laid out as the desktop shell lays out a Code window: the titlebar, the explorer on the sidebar's material, and the editor on a card. */
export function CodeApp({
  connection,
  folder,
  home,
  settings,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly home: string;
  readonly settings: CodeSettings;
}): ReactElement {
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);
  const [tabs, setTabs] = useState<readonly string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [catalog] = useState(() => codeCatalog(settings));
  const [place, setPlace] = useState<SettingsPlace | null>(null);
  const lastPlace = useRef<SettingsPlace>({ category: "editor", query: "" });

  const showSettings = (next: SettingsPlace | null): void => {
    if (next !== null) lastPlace.current = next;
    setPlace(next);
  };

  useMountEffect(() => {
    const toggle = (event: KeyboardEvent): void => {
      if (event.key !== "," || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      setPlace((open) => (open === null ? lastPlace.current : null));
    };

    window.addEventListener("keydown", toggle);

    return () => window.removeEventListener("keydown", toggle);
  });

  const open = (path: string): void => {
    setTabs((before) => (before.includes(path) ? before : [...before, path]));
    setActive(path);
  };

  const close = (path: string): void => {
    const left = tabs.filter((tab) => tab !== path);

    setTabs(left);

    if (active === path) setActive(left.at(-1) ?? null);
  };

  return (
    <div {...props(styles.shell)}>
      <FileTypeIconSprite />
      <header {...props(titlebarStyles.bar)}>
        <div {...props(styles.sidebarWidth, titlebarStyles.sidebarSlot)} />
        <div {...props(titlebarStyles.titleSlot)}>
          <span {...props(titlebarStyles.sessionTitle, truncate)}>{folder.split("/").at(-1)}</span>
        </div>
      </header>
      <SettingsScopeContext value={{ connection, folder, home, active }}>
        <div {...props(styles.stage)}>
          <aside
            aria-label={place === null ? "Explorer" : "Settings"}
            {...props(styles.sidebarWidth, styles.sidebar)}
          >
            <div hidden={place !== null} {...props(styles.fill)}>
              <Explorer connection={connection} folder={folder} onOpen={open} />
            </div>
            {place !== null && (
              <SettingsNavigation
                catalog={catalog}
                settings={settings}
                place={place}
                onPlace={showSettings}
                onClose={() => showSettings(null)}
              />
            )}
          </aside>
          <main {...props(styles.card)}>
            <CodeEditor
              connection={connection}
              folder={folder}
              settings={settings}
              tabs={tabs}
              active={active}
              hidden={place !== null}
              onActivate={setActive}
              onClose={close}
            />
            {place !== null && (
              <SettingsContent catalog={catalog} settings={settings} place={place} />
            )}
            <footer role="status" {...props(styles.status)}>
              {stateText(state)}
            </footer>
          </main>
        </div>
      </SettingsScopeContext>
    </div>
  );
}

const styles = create({
  shell: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    backgroundColor: role.windowWash,
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
    color: role.contentPrimary,
    fontFamily: type.fontSans,
  },
  stage: { display: "flex", flex: 1, minHeight: 0 },
  sidebarWidth: { "--nyte-sidebar-width": "256px" },
  sidebar: { display: "flex", flexDirection: "column", width: sidebar.width, flexShrink: 0 },
  fill: {
    display: { default: "flex", ":is([hidden])": "none" },
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
  },
  card: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    marginInlineEnd: shell.cardInset,
    marginBlockEnd: shell.cardInset,
    borderRadius: shell.cardRadius,
    boxShadow: `0 0 0 1px ${role.strokeQuaternary}`,
    backgroundColor: role.surfaceMaterial,
    overflow: "clip",
  },
  status: {
    paddingBlock: space.s1,
    paddingInline: space.s3,
    borderBlockStartWidth: 1,
    borderBlockStartStyle: "solid",
    borderBlockStartColor: role.strokeQuaternary,
    color: role.contentSecondary,
    fontSize: type.fontXs,
  },
});
