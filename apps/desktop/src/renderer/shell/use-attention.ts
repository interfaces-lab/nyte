import type { ActivityRecord, ChatsRow, IdChat, SettingsSetting } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ASKED, planAttention, readAlertSettings } from "@nyte-ai/sdk/view";
import { getShellBridge, notifyInPage } from "../lib/shell-bridge.ts";
import type { AttentionDelivery, AttentionSeen } from "@nyte-ai/sdk/view";

const FAILED_SHOWN_MS = 10_000;

export interface AttentionInput {
  /** The rows `chats.watch` lists, or undefined until it has. */
  readonly rows: readonly ChatsRow[] | undefined;
  /** The records `activity.watch` lists, or undefined until it has. */
  readonly records: readonly ActivityRecord[] | undefined;
  /** The settings `settings.watch` lists, or undefined until it has. */
  readonly settings: readonly SettingsSetting[] | undefined;
  /** The chat this window shows. */
  readonly looking: IdChat | undefined;
  readonly onOpenChat: (chat: IdChat) => void;
}

/**
 * Tells the person when a chat needs them, fails or is done, as the `notifications.*` settings
 * choose: a toast for a failure or an end in a chat this window doesn't show. In the desktop app,
 * main shows the system notifications once for every window; a page in a browser shows its own while
 * it isn't focused, and a click opens the chat. Nothing is told until every feed has been read once,
 * so what was already so at launch says nothing.
 *
 * What waits on the person outside any chat, such as an MCP server that needs a sign-in, has no row
 * in the sidebar, so its toast stays for as long as it waits.
 */
export function useAttention(input: AttentionInput): void {
  const [since] = useState(() => Date.now());
  const seen = useRef<AttentionSeen | undefined>(undefined);
  const waiting = useRef<ReadonlySet<string>>(new Set());
  const { rows, records, settings } = input;

  const openChat = useEffectEvent((chat: IdChat) => input.onOpenChat(chat));

  const deliver = useEffectEvent((deliveries: readonly AttentionDelivery[]) => {
    const { looking, onOpenChat } = input;
    const inPage = getShellBridge().platform === "web";
    for (const delivery of deliveries) {
      if (inPage) {
        notifyInPage({ title: delivery.title, body: delivery.body, silent: !delivery.sound }, () =>
          onOpenChat(delivery.chat),
        );
      }

      if (delivery.state === "waiting" || delivery.chat === looking) continue;
      const id = `attention:${delivery.chat}`;
      toast.close(id);
      toast.add({
        id,
        type: delivery.state === "failed" ? "error" : "info",
        title: delivery.title,
        description: delivery.body,
        ...(delivery.state === "failed" ? { timeout: FAILED_SHOWN_MS } : {}),
        actionProps: { children: "Open Chat", onClick: () => onOpenChat(delivery.chat) },
      });
    }
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Notifications and toasts are told once per change the server's feeds report.
  useEffect(() => {
    if (rows === undefined || records === undefined || settings === undefined) return;
    const plan = planAttention({
      previous: seen.current,
      rows,
      records,
      settings: readAlertSettings(settings),
      since,
    });
    seen.current = plan.seen;
    deliver(plan.deliveries);
  }, [rows, records, settings, since]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- The toast store lives outside React, and its toasts follow the records the server reports.
  useEffect(() => {
    const asks = (records ?? []).filter(
      (record) => record.state === "blocked" && record.chat === undefined,
    );
    const ids = new Set(asks.map((record) => `waiting:${record.id}`));

    for (const id of waiting.current) if (!ids.has(id)) toast.close(id);

    for (const record of asks) {
      const id = `waiting:${record.id}`;
      if (waiting.current.has(id)) continue;
      toast.add({ id, type: "warning", title: record.title ?? ASKED, description: record.msg });
    }

    waiting.current = ids;
  }, [records]);

  useMountEffect(() => getShellBridge().onNotificationClick((chat) => openChat(chat)));
}
