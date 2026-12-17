import type { ActivityRecord, ChatsRow, IdChat, SettingsSetting } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import type { HeldToast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { ASKED, chatDisplayTitle, planAttention, readAlertSettings } from "@nyte-ai/sdk/view";
import { listenerSet } from "../lib/listener-set.ts";
import { getShellBridge, notifyInPage } from "../lib/shell-bridge.ts";
import type { AttentionDelivery, AttentionSeen } from "@nyte-ai/sdk/view";

const URGENT_KINDS: ReadonlySet<ActivityRecord["kind"]> = new Set([
  "permission",
  "question",
  "secret",
]);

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

export interface Attention {
  /** One Needs You row per chat that waits on the person now. */
  readonly waiting: readonly HeldToast[];
  readonly urgent: boolean;
  readonly dismiss: (id: string) => void;
}

/**
 * Tells the person when a chat needs them, fails or is done, as the `notifications.*` settings
 * choose: a toast for a failure or an end in a chat this window doesn't show, which a failure
 * leaves in Needs You. In the desktop app, main shows the system notifications once for every
 * window; a page in a browser shows its own while it isn't focused, and a click opens the chat.
 * Nothing is told until every feed has been read once, so what was already so at launch says
 * nothing. The chats waiting on the person come back as Needs You rows.
 */
export function useAttention(input: AttentionInput): Attention {
  const [since] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const seen = useRef<AttentionSeen | undefined>(undefined);
  const [stamps] = useState(firstSeenStore);
  const firstSeen = useSyncExternalStore(stamps.subscribe, stamps.get);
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

  // oxlint-disable-next-line nyte-code/no-direct-effect -- A record carries no time, so the time this window first saw it stands in.
  useEffect(() => {
    const ids = (records ?? []).flatMap((record) =>
      record.state === "blocked" ? [waitingId(record)] : [],
    );
    stamps.note(ids);
  }, [records, stamps]);

  useMountEffect(() => getShellBridge().onNotificationClick((chat) => openChat(chat)));

  const titles = new Map((rows ?? []).map((row) => [row.id, chatDisplayTitle(row)]));
  const asked = new Set<IdChat>();
  const waiting: HeldToast[] = [];
  let urgent = false;

  for (const record of records ?? []) {
    if (record.state !== "blocked") continue;
    if (record.chat !== undefined && asked.has(record.chat)) continue;
    if (record.chat !== undefined) asked.add(record.chat);

    const id = waitingId(record);
    if (dismissed.has(id)) continue;
    if (URGENT_KINDS.has(record.kind)) urgent = true;

    const chat = record.chat;
    waiting.push({
      id,
      type: "warning",
      title:
        chat === undefined
          ? (record.title ?? ASKED)
          : (titles.get(chat) ?? record.title ?? chatDisplayTitle(undefined)),
      description: chat === undefined ? record.msg : ASKED,
      actionProps:
        chat === undefined
          ? undefined
          : { children: "Open Chat", onClick: () => input.onOpenChat(chat) },
      data: { at: firstSeen.get(id) },
    });
  }

  return {
    waiting,
    urgent,
    dismiss: (id) => setDismissed((current) => new Set([...current, id])),
  };
}

function waitingId(record: ActivityRecord): string {
  return `waiting:${record.id}`;
}

function firstSeenStore() {
  const listeners = listenerSet();
  let stamps: ReadonlyMap<string, number> = new Map();

  return {
    get: (): ReadonlyMap<string, number> => stamps,
    subscribe: listeners.subscribe,
    note(ids: readonly string[]): void {
      if (ids.length === stamps.size && ids.every((id) => stamps.has(id))) return;
      const now = Date.now();
      stamps = new Map(ids.map((id) => [id, stamps.get(id) ?? now]));
      listeners.notify();
    },
  };
}
