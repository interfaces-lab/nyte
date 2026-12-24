// Navigation as a bar: what the sidebar holds, laid along the top or bottom edge.
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { taskStateForChat } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, shadow } from "@nyte-ai/ui/styles/vars.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { tabStripStyles } from "../../../apps/desktop/src/renderer/chrome/tab-strip.stylex.ts";
import { titlebarStyles } from "../../../apps/desktop/src/renderer/chrome/titlebar.stylex.ts";
import { TaskMark } from "../../../apps/desktop/src/renderer/shared/task-mark.tsx";
import { WindowSwitch } from "../../../apps/desktop/src/renderer/shell/window-switch.tsx";
import { shell } from "../../../apps/desktop/src/renderer/theme/schema.stylex.ts";
import { BLOCKED } from "./fixtures.ts";
import { BarMenu } from "./menus.tsx";

const noop = (): void => undefined;

const TAB_MIN = 140;
const TAB_MAX = 200;
/** Everything on the bar but the tabs: folder, New Chat, a gap to drag by, ⋯, the window switch and the end padding. */
const FIXED = 219;

const styles = create({
  bar: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    boxSizing: "border-box",
    flexShrink: 0,
    height: `calc(${shell.headerHeight} + 2 * ${shell.cardInset})`,
    paddingInline: 14,
  },
  floating: {
    position: "absolute",
    zIndex: 5,
    insetInline: shell.cardInset,
    height: shell.headerHeight,
    paddingInline: 6,
    borderRadius: shell.cardRadius,
    backgroundColor: role.bgChrome,
    "--nyte-hairline-elevation": shadow.shadowXl,
  },
  lead: (width: number) => ({ paddingInlineStart: width }),
  slot: (width: number) => ({ display: "flex", flexShrink: 0, width }),
  folder: { flexShrink: 0, marginInlineEnd: space.s1 },
  tabs: { display: "flex", alignItems: "center", gap: space.s0_5, flex: "0 1 auto", minWidth: 0 },
  spring: { flex: 1, minWidth: space.s4 },
});

function ChatTab({
  row,
  active,
  width,
}: {
  readonly row: ChatsRow;
  readonly active: boolean;
  readonly width: number;
}): ReactElement {
  const mark = taskStateForChat(row, BLOCKED);

  return (
    <div {...props(styles.slot(width))}>
      <div {...props(tabStripStyles.tab, active && [tabStripStyles.tabActive, hairline.ring])}>
        <span {...props(tabStripStyles.tabButton, tabStripStyles.tabButtonUnclosable)}>
          {(mark !== "done" || row.unread) && (
            <span {...props(tabStripStyles.glyph)}>
              <TaskMark state={mark} unread={row.unread} />
            </span>
          )}
          <span
            {...props(
              truncate,
              tabStripStyles.label,
              row.unread === true && tabStripStyles.labelUnread,
            )}
          >
            {row.title}
          </span>
        </span>
      </div>
    </div>
  );
}

export function NavigationBar({
  edge,
  floating,
  lights,
  width,
  chats,
  activeChat,
  listOpen,
  menuOpen,
}: {
  readonly edge: "above" | "below";
  readonly floating: boolean;
  readonly lights: boolean;
  readonly width: number;
  readonly chats: readonly ChatsRow[];
  readonly activeChat: string;
  readonly listOpen: boolean;
  readonly menuOpen: boolean;
}): ReactElement {
  const start = edge === "above" && lights ? (floating ? 85 : 93) : undefined;
  const room = width - (start ?? 14) - (floating ? 16 : 0) - FIXED;
  const fits = Math.max(1, Math.min(chats.length, Math.floor(room / TAB_MIN)));
  const tab = Math.min(TAB_MAX, Math.floor(room / fits) - 2);
  // A chat the bar has no room for still gets to say it needs you.
  const waiting = chats.slice(fits).some((row) => row.unread === true || BLOCKED.has(row.id));

  return (
    <nav
      aria-label="Chats"
      data-kit-bar={edge}
      {...props(
        styles.bar,
        floating && [hairline.floatingRing, styles.floating],
        start !== undefined && styles.lead(start),
      )}
      style={{
        ...props(start !== undefined && styles.lead(start)).style,
        ...(floating ? (edge === "above" ? { top: 8 } : { bottom: 8 }) : {}),
      }}
    >
      <span {...props(titlebarStyles.control, styles.folder)}>
        <Button
          size="sm"
          icon="folder"
          aria-expanded={listOpen}
          data-popup-open={listOpen ? "" : undefined}
          onClick={noop}
        >
          nyte
          <Icon name="chevron-down" size="2xs" />
        </Button>
        {waiting && <span aria-hidden data-kit-attention="" {...props(titlebarStyles.attention)} />}
      </span>
      <div {...props(styles.tabs)}>
        {chats.slice(0, fits).map((row) => (
          <ChatTab key={row.id} row={row} active={row.id === activeChat} width={tab} />
        ))}
      </div>
      <Button size="sm" iconOnly icon="new-chat" aria-label="New Chat" onClick={noop} />
      <span {...props(styles.spring)} />
      <BarMenu edge={edge} open={menuOpen} />
      <WindowSwitch here="nyte" mac onSwitch={noop} />
    </nav>
  );
}
