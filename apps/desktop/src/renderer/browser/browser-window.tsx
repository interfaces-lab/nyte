import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffect, useEffectEvent } from "react";
import type { ReactElement } from "react";
import type { BrowserEvent } from "../../shared/browser-contract.ts";
import { workbench } from "../workbench/store.ts";
import { rememberAgentParent, setWorkingChats } from "./browser-agents.ts";
import { browserBridge } from "./browser-bridge.ts";
import { applyBrowserGuests, BrowserGuestHost } from "./browser-guests.tsx";
import { applyBrowserHistory } from "./browser-history.ts";
import {
  applyBrowserAgentClosed,
  applyBrowserAgentOpened,
  applyBrowserEvent,
  applyBrowserKey,
  applyBrowserPick,
} from "./browser-surfaces.ts";

const WORKING = new Set(["queued", "running", "stopping", "unresponsive"]);

interface AgentChat {
  readonly folder: string | undefined;
  readonly parent: string | undefined;
}

/**
 * The window's side of the integrated browser: it hosts every page main lists as a `<webview>`,
 * hears main's browser events, and opens a Browser tab in a chat folder's workbench when that
 * chat's agent opens a page. Where the app runs without the desktop shell it renders nothing.
 */
export function BrowserWindow({
  connection,
  chats,
}: {
  readonly connection: Connection;
  /** The chats the window knows, to find an agent's folder and tell when it is at work. */
  readonly chats: readonly ChatsRow[];
}): ReactElement | null {
  const browser = browserBridge();

  const working = chats.flatMap((row) => (WORKING.has(row.status ?? "") ? [row.id] : [])).join(" ");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tells the Browser tabs which chats' agents are at work, after each render that changes them
  useEffect(
    () => setWorkingChats(new Set(working.split(" ").filter((id) => id !== ""))),
    [working],
  );

  const findChat = useEffectEvent(async (chat: string): Promise<AgentChat> => {
    const row = chats.find((candidate) => candidate.id === chat);

    if (row !== undefined) return { folder: row.folder, parent: row.parent };
    const read = await connection.call("chats.read", { chat });

    return { folder: read.chat.folder, parent: read.chat.parent?.chat };
  });

  const hear = useEffectEvent((event: BrowserEvent): void => {
    switch (event.kind) {
      case "browser_guests":
        applyBrowserGuests(event);

        return;
      case "browser_changed":
      case "browser_download":
      case "browser_open_tab":
      case "browser_login_requested":
        applyBrowserEvent(event);

        return;
      case "browser_history_changed":
        applyBrowserHistory(event);

        return;
      case "browser_key":
        applyBrowserKey(event);

        return;
      case "browser_design_pick":
        applyBrowserPick(event);

        return;
      case "browser_agent_opened":
        void findChat(event.chat).then(
          ({ folder, parent }) => {
            rememberAgentParent(event.chat, parent);

            if (folder !== undefined) applyBrowserAgentOpened(workbench, folder, event);
          },
          () => undefined,
        );

        return;
      case "browser_agent_closed":
        applyBrowserAgentClosed(workbench, event.surface);

        return;
      default: {
        const _exhaustive: never = event;

        return _exhaustive;
      }
    }
  });

  useMountEffect(() => browser?.onEvent((event) => hear(event)));

  return browser === undefined ? null : <BrowserGuestHost browser={browser} />;
}
