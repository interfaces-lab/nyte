import type { ActivityRecord, ChatsRow, IdChat, SettingsSetting } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ASKED, planAttention, readAlertSettings } from "@nyte-ai/sdk/view";
import { getShellBridge, notifyInPage } from "../lib/shell-bridge.ts";
import type { AttentionDelivery, AttentionSeen } from "@nyte-ai/sdk/view";

const FAILED_SHOWN_MS = 10_000;

export interface AttentionInput {
  readonly rows: readonly ChatsRow[] | undefined;
  readonly records: readonly ActivityRecord[] | undefined;
  readonly settings: readonly SettingsSetting[] | undefined;
  readonly looking: IdChat | undefined;
  readonly onOpenChat: (chat: IdChat) => void;
  readonly onWarmChat: (chat: IdChat) => void;
}

export function useAttention(input: AttentionInput): void {
  const [since] = useState(() => Date.now());
  const seen = useRef<AttentionSeen | undefined>(undefined);
  const waiting = useRef<ReadonlySet<string>>(new Set());
  const { rows, records, settings } = input;

  const openChat = useEffectEvent((chat: IdChat) => input.onOpenChat(chat));

  const deliver = useEffectEvent((deliveries: readonly AttentionDelivery[]) => {
    const { looking, onOpenChat, onWarmChat } = input;
    const inPage = getShellBridge().platform === "web";
    for (const delivery of deliveries) {
      if (delivery.chat !== looking) onWarmChat(delivery.chat);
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
