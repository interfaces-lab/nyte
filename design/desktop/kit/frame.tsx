// The desktop window, composed from the app's own parts, with navigation on any of the four edges.
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { floatingSurfaceStyles } from "@nyte-ai/ui/styles/floating-surface.stylex";
import { menu as menuSize, space } from "@nyte-ai/ui/styles/schema.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { role, shadow } from "@nyte-ai/ui/styles/vars.stylex";
import { ToastProvider } from "@nyte-ai/ui/toast";
import { Toggle } from "@nyte-ai/ui/toggle";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { CARD_GAP, cardPane } from "../../../apps/desktop/src/renderer/chrome/pane-chrome.tsx";
import { titlebarStyles } from "../../../apps/desktop/src/renderer/chrome/titlebar.stylex.ts";
import { shellLayoutStyles } from "../../../apps/desktop/src/renderer/chrome/window.stylex.ts";
import { PaneLayout } from "../../../apps/desktop/src/renderer/layout/pane-layout.tsx";
import { topGroups } from "../../../apps/desktop/src/renderer/layout/tree.ts";
import { WindowSwitch } from "../../../apps/desktop/src/renderer/shell/window-switch.tsx";
import { Sidebar } from "../../../apps/desktop/src/renderer/sidebar/sidebar.tsx";
import { shell } from "../../../apps/desktop/src/renderer/theme/schema.stylex.ts";
import { toggleRailCompact } from "../../../apps/desktop/src/renderer/workbench/rail-model.ts";
import { workbench } from "../../../apps/desktop/src/renderer/workbench/store.ts";
import { RAIL_PANE_WIDTH_MIN } from "../../../apps/desktop/src/renderer/workbench/width.ts";
import { updateFrame } from "../../../apps/desktop/src/renderer/workbench/workbench-frame.ts";
import { WorkbenchPanel } from "../../../apps/desktop/src/renderer/workbench/workbench-panel.tsx";
import { NavigationBar } from "./bar.tsx";
import { ChatBody, ChatHead } from "./chat.tsx";
import { ASKS, BLOCKED, chatLayout, CHATS, NYTE, WORKSPACES } from "./fixtures.ts";
import type { Panes } from "./fixtures.ts";
import "./panels.tsx";
import { Rail } from "./rail.tsx";

export type Placement = "above" | "left" | "right" | "below";
export type Navigation = "shown" | "hidden" | "peek" | "list";
export type OpenMenu = "none" | "bar" | "pane";
export type Workbench = "rail" | "icons" | "open" | "split" | "maximized";

const SIDEBAR = 250;
const INSET = 8;
/** Where the toggle starts, past the traffic lights: --nyte-titlebar-traffic-light-inset. */
const LIGHTS = 93;
const EDGE = 10;
const TOGGLE = 24;

const noop = (): void => undefined;

const styles = create({
  root: { position: "relative", width: "100%", height: "100%", overflow: "hidden" },
  shell: { height: "100%" },
  mirrored: { flexDirection: "row-reverse" },
  stacked: { flexDirection: "column" },
  sidebar: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: "clip",
  },
  rail: { position: "absolute", inset: 0, display: "flex", flexDirection: "column" },
  row: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  chat: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  floating: {
    position: "absolute",
    zIndex: 5,
    display: "flex",
    flexDirection: "column",
    overflow: "clip",
    borderRadius: shell.cardRadius,
    backgroundColor: role.bgChrome,
    "--nyte-hairline-elevation": shadow.shadowXl,
  },
  list: {
    position: "absolute",
    zIndex: 5,
    display: "flex",
    flexDirection: "column",
    overflow: "clip",
    borderRadius: menuSize.radius,
  },
  filter: {
    display: "grid",
    flexShrink: 0,
    paddingInline: 10,
    paddingBlockStart: 10,
    paddingBlockEnd: space.s1,
  },
  light: { position: "absolute", top: 18, width: 14, height: 14, borderRadius: 7 },
  lights: { position: "absolute", zIndex: 6, top: 0, left: 0 },
});

const connection = {
  state: {
    get: () => ({
      kind: "open",
      server: { id: "s", name: "Studio", version: "1", build: "1", schema: "s" },
      fit: "fits",
    }),
    subscribe: () => noop,
  },
  supports: () => true,
  call: () => new Promise(noop),
  async *watch() {},
} as unknown as Connection;

const seeded = new Set<string>();

/** Puts the app's own workbench store into the state asked for, once per state. */
function seed(
  folder: string,
  state: Workbench,
  stage: number,
  chatMin: number,
  width: number,
): void {
  if (seeded.has(folder)) return;
  seeded.add(folder);
  updateFrame(folder, { stage, chatMin, body: { width, height: 600 } });
  if (state === "icons") toggleRailCompact(folder);
  if (state === "rail" || state === "icons") return;
  const send = workbench.dispatch;
  send(folder, { kind: "set-width", pixels: width });
  send(folder, {
    kind: "open-changes",
    id: "changes",
    scope: { kind: "uncommitted" },
    path: null,
  });
  send(folder, {
    kind: "add",
    tab: { id: "browser", kind: "browser", url: "http://localhost:3000", surface: null },
    activate: false,
  });
  send(folder, {
    kind: "add",
    tab: { id: "term", kind: "terminal", terminal: "term_1", owner: "user" },
    activate: false,
  });
  if (state === "split") {
    send(folder, {
      kind: "layout",
      action: {
        kind: "move",
        pane: "term",
        place: { kind: "beside", target: "changes", edge: "bottom" },
      },
    });
    send(folder, { kind: "activate", id: "changes" });
  }
  if (state === "maximized") send(folder, { kind: "toggle-maximized" });
}

function TrafficLights(): ReactElement {
  return (
    <div aria-hidden {...props(styles.lights)}>
      {["#ff5f57", "#febc2e", "#28c840"].map((color, index) => (
        <span
          key={color}
          {...props(styles.light)}
          style={{ left: 18 + index * 23, backgroundColor: color }}
        />
      ))}
    </div>
  );
}

function NavigationToggle({
  placement,
  shown,
}: {
  readonly placement: Placement;
  readonly shown: boolean;
}): ReactElement {
  const side = placement === "left" || placement === "right" ? placement : "bottom";

  return (
    <Toggle
      size="sm"
      iconOnly
      indicator="glyph"
      aria-label="Navigation"
      pressed={shown}
      onPressedChange={noop}
    >
      <span
        style={{
          display: "inline-flex",
          transform: placement === "above" ? "scaleY(-1)" : undefined,
        }}
      >
        <PanelToggleIcon side={side} visible={shown} size="sm" />
      </span>
    </Toggle>
  );
}

function ChatList({ list = false }: { readonly list?: boolean }): ReactElement {
  return (
    <nav
      aria-label="Sessions and workspaces"
      data-kit-list={list ? "" : undefined}
      {...props(styles.sidebar)}
    >
      <Sidebar
        chats={CHATS}
        selectedChatId="chat_layout"
        blockedChatIds={BLOCKED}
        askByChatId={ASKS}
        workspaces={WORKSPACES}
        openFolder={NYTE}
        mac
        account={{ kind: "signed_in", login: "sam" }}
        machineName="Studio"
        onNewChat={noop}
        onOpenSearch={noop}
        onOpenFolder={noop}
        onSelectChat={noop}
        onSelectDraft={noop}
        onDeleteDraft={noop}
        onPinChat={noop}
        onArchiveChat={noop}
        onDeleteChat={noop}
        onRenameChat={noop}
        onCheckForUpdates={noop}
        onOpenExternal={noop}
      />
    </nav>
  );
}

export interface ShellFrameProps {
  readonly placement: Placement;
  readonly navigation: Navigation;
  readonly workbench: Workbench;
  readonly workbenchSide: "opposite" | "right";
  readonly panes: Panes;
  readonly menu: OpenMenu;
  readonly fullScreen: boolean;
}

export function ShellFrame({
  placement,
  navigation,
  workbench: bench,
  workbenchSide,
  panes,
  menu,
  fullScreen,
}: ShellFrameProps): ReactElement {
  const width = window.innerWidth;
  const bar = placement === "above" || placement === "below";
  const shown = navigation === "shown" || (bar && navigation === "list");
  // Below has no peek: the bar would cover the composer, and that edge of the screen may be the Dock's.
  const peek = navigation === "peek" && placement !== "below";
  const side = placement === "right" && workbenchSide === "opposite" ? "left" : "right";
  const docked = !bar && shown;
  const stage = width - (docked ? SIDEBAR + INSET : 2 * INSET);
  const chatMin = (panes === "beside" ? 648 : 360) + CARD_GAP;
  const benchWidth = Math.min(560, Math.max(360, stage - chatMin));
  const narrow = stage < 360 + chatMin;
  const open = bench !== "rail" && bench !== "icons";
  const covering = open && (bench === "maximized" || narrow);
  const folder = `/${[placement, navigation, bench, side, panes, String(width)].join("-")}/nyte`;

  useState(() => seed(folder, bench, stage, chatMin, benchWidth));

  // The two corners the window's own controls sit in, and how much of each a pane must clear.
  const lights = fullScreen ? EDGE : LIGHTS;
  const barAtTop = placement === "above" && (shown || peek);
  const toggleAtLights = placement !== "right" && !shown;
  const lead =
    docked && placement === "left"
      ? 0
      : barAtTop
        ? 0
        : toggleAtLights
          ? lights + TOGGLE + 8
          : fullScreen
            ? 0
            : lights - INSET;
  const trail = placement === "right" && !shown ? 14 - INSET + TOGGLE + 4 : 0;
  const benchLeads = covering || (open && side === "left");
  const benchTrails = covering || (open && side === "right");

  // Where the focused pane's ⋯ ends. Only elyx.css reads this; the app's menu finds its own place.
  const paneSpan = stage - (open ? benchWidth + CARD_GAP : 0);
  const paneEnd =
    (docked && placement === "left" ? SIDEBAR : INSET) +
    (open && side === "left" ? benchWidth + CARD_GAP : 0) +
    (panes === "beside" ? (paneSpan - CARD_GAP) / 2 : paneSpan);
  const menuPlace = {
    "--kit-menu-end": `${String(
      width -
        paneEnd +
        (trail > 0 && panes !== "beside" ? trail : 11) +
        (side === "right" ? TOGGLE + 2 : 0) +
        (panes === "one" ? 0 : TOGGLE + 2),
    )}px`,
    "--kit-menu-top": `${String((placement === "above" && shown ? 50 : INSET) + 33)}px`,
  } as CSSProperties;

  const layout = chatLayout(panes);
  const top = topGroups(layout).map((group) => group.id);
  const paneWidth = (stage - (open ? benchWidth + CARD_GAP : 0)) / (panes === "beside" ? 2 : 1);
  const iconRail = bench === "icons" || paneWidth < RAIL_PANE_WIDTH_MIN;
  const rowFor = (id: string): ChatsRow => CHATS.find((row) => row.id === id) ?? CHATS[0];

  const chat = (
    <div
      data-kit-trail={trail > 0 && !benchTrails ? "chat" : undefined}
      {...props(styles.chat)}
      style={
        {
          "--nyte-shell-lead-clear": `${String(benchLeads ? 0 : lead)}px`,
          "--kit-trail": `${String(trail)}px`,
        } as CSSProperties
      }
    >
      <PaneLayout
        layout={layout}
        onAction={noop}
        onSplit={noop}
        onClose={noop}
        paneLabel={() => "Chat"}
        metrics={{ gap: CARD_GAP, min: { width: 320, height: 200 } }}
        separatorLabel="Resize chat panes"
        paneStyle={cardPane}
        renderPane={(pane) => {
          const row = rowFor(pane.content.kind === "chat" ? pane.content.chat : "");
          const focused = pane.id === layout.focus[0];

          return (
            <div
              data-kit-pane=""
              data-kit-focused={focused ? "" : undefined}
              data-kit-end={pane.id === top.at(-1) ? "" : undefined}
            >
              <ChatHead
                row={row}
                folder={folder}
                workbenchSide={side}
                workbenchOpen={open}
                menuOpen={menu === "pane"}
                menuPlace={menuPlace}
              />
              <div
                data-kit-rail={side}
                data-kit-rail-size={!focused || open ? "none" : iconRail ? "icons" : "rows"}
                {...props(styles.row)}
              >
                <ChatBody row={row} connection={connection} />
                {focused && !open && <Rail folder={folder} side={side} icons={iconRail} />}
              </div>
            </div>
          );
        }}
      />
    </div>
  );

  const main = (
    <div {...props(shellLayoutStyles.column)}>
      <main
        {...props(shellLayoutStyles.main)}
        style={{
          marginTop: placement === "above" && shown ? 0 : INSET,
          marginBottom: placement === "below" && shown ? 0 : INSET,
          marginLeft: docked && placement === "left" ? 0 : INSET,
          marginRight: docked && placement === "right" ? 0 : INSET,
        }}
      >
        <div
          {...props(styles.row)}
          style={{
            containerType: "inline-size",
            flexDirection: side === "left" ? "row-reverse" : "row",
          }}
        >
          {!covering && chat}
          {open && (
            <div
              data-kit-workbench={side}
              data-kit-covering={covering ? "" : undefined}
              data-kit-lead={benchLeads ? "" : undefined}
              data-kit-trail={trail > 0 && benchTrails ? "workbench" : undefined}
              style={
                {
                  display: "flex",
                  flex: covering ? 1 : "none",
                  minWidth: 0,
                  "--kit-lead": `${String(lead)}px`,
                  "--kit-trail": `${String(trail)}px`,
                } as CSSProperties
              }
            >
              <WorkbenchPanel
                connection={connection}
                folder={folder}
                chat={"chat_layout"}
                runs={undefined}
                stageWidth={stage}
                covering={covering}
                card
              />
            </div>
          )}
        </div>
      </main>
    </div>
  );

  const toggle = <NavigationToggle placement={placement} shown={shown} />;
  const chats = CHATS.filter((row) => row.folder === NYTE);
  const navigationBar = (floating: boolean): ReactNode =>
    bar && (
      <NavigationBar
        edge={placement}
        floating={floating}
        lights={!fullScreen}
        width={width}
        chats={chats}
        activeChat="chat_layout"
        listOpen={navigation === "list"}
        menuOpen={menu === "bar"}
      />
    );

  // Under the folder button: 13px down the bar, 24px tall, 4px off.
  const listEdge = placement === "above" ? { top: 41 } : { bottom: 41 };

  return (
    <TooltipProvider>
      <ToastProvider>
        <div data-nyte-shell="" {...props(styles.root)}>
          <div
            {...props(
              shellLayoutStyles.shell,
              styles.shell,
              placement === "right" && styles.mirrored,
              bar && styles.stacked,
            )}
          >
            {placement === "above" && shown && navigationBar(false)}
            {docked && (
              <div
                {...props(
                  shellLayoutStyles.sidebarSeat,
                  shellLayoutStyles.sidebarSeatWidth(SIDEBAR),
                )}
              >
                <div {...props(titlebarStyles.sidebarHead)}>
                  <div
                    {...props(titlebarStyles.sidebarControls(SIDEBAR))}
                    style={{
                      ...props(titlebarStyles.sidebarControls(SIDEBAR)).style,
                      width: SIDEBAR,
                      ...(placement === "right"
                        ? { paddingLeft: 10, paddingRight: 46 }
                        : { paddingLeft: lights + TOGGLE + 4 }),
                      justifyContent: placement === "right" ? "flex-start" : "flex-end",
                    }}
                  >
                    <WindowSwitch here="nyte" mac onSwitch={noop} />
                  </div>
                </div>
                <div {...props(shellLayoutStyles.railSeat)}>
                  <div {...props(styles.rail)}>
                    <ChatList />
                  </div>
                </div>
              </div>
            )}
            {main}
            {placement === "below" && shown && navigationBar(false)}
          </div>
          {(!bar || !(shown || peek)) && (
            <div
              data-kit-toggle={placement}
              {...props(titlebarStyles.head)}
              style={placement === "right" ? undefined : { left: lights }}
            >
              <span {...props(titlebarStyles.control)}>
                {toggle}
                {!shown && (
                  <span aria-hidden data-kit-attention="" {...props(titlebarStyles.attention)} />
                )}
              </span>
            </div>
          )}
          {peek && bar && navigationBar(true)}
          {peek && !bar && (
            <aside
              {...props(hairline.floatingRing, styles.floating)}
              style={{ top: 42, bottom: INSET, width: SIDEBAR, [placement]: INSET }}
            >
              <ChatList />
            </aside>
          )}
          {navigation === "list" && bar && (
            <aside
              {...props(floatingSurfaceStyles.popup, styles.list)}
              style={{
                ...listEdge,
                left: placement === "above" && !fullScreen ? LIGHTS : 14,
                width: 300,
                height: 420,
              }}
            >
              <div {...props(styles.filter)}>
                <Input
                  size="sm"
                  icon="search"
                  placeholder="Filter chats…"
                  aria-label="Filter chats"
                />
              </div>
              <ChatList list />
            </aside>
          )}
          {!fullScreen && <TrafficLights />}
          <FileTypeIconSprite />
        </div>
      </ToastProvider>
    </TooltipProvider>
  );
}
