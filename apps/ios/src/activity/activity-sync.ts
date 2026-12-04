import { useEffect, useState } from "react";
import { AppState, useColorScheme } from "react-native";
import {
  isLiveActivityActive,
  startLiveActivity,
  stopLiveActivity,
  updateLiveActivity,
} from "@use-voltra/ios-client";
import type { HostAddress } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { activeHost } from "../computers/host-runtime.ts";
import { useSessions } from "../computers/live.ts";
import type { KeyValue } from "../store/saved.ts";
import type { ColorScheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { activityVariants } from "./activity-content.tsx";
import { attentionKey, tellStory } from "./activity-story.ts";
import { hostLink } from "./app-links.ts";
import { INBOX_WINDOW, splitAttention, leadingChat } from "./attention.ts";
import type { Attention } from "./attention.ts";

const ACTIVITY = "nyte-work";

const STALE_AFTER_MS = 2 * 60_000;

const RENEW_MS = 60_000;

// WARNING: Voltra drops a stale date in the past, so dimming sets one a second ahead.
const STALE_NOW_MS = 1000;

/** The path of a host link that opens the chat leading the activity when it is tapped. */
export const LEADING_CHAT_PATH = "leading-chat";

const LEADING_CHAT_KEY = "activity.leading-chat";

let shown: { readonly url: string; readonly content: string; readonly renewal: number } | undefined;

let lastLive: { readonly host: HostAddress; readonly attention: Attention } | undefined;

let queue: Promise<void> = Promise.resolve();

/**
 * Keeps the Lock Screen and Dynamic Island in line with the active host's chats while the app
 * runs. When the host stops answering, the activity keeps its last chats and goes stale, which
 * dims it and stops its clocks. It ends when nothing runs or waits, or when no host is saved.
 */
export function useLiveActivitySync(): void {
  const { client, host, store } = useHost();
  const status = useHostStatus().status;
  const sessions = useSessions(client, INBOX_WINDOW)?.sessions;
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const [renewal, setRenewal] = useState(0);
  const unreachable =
    status.kind === "offline" || status.kind === "away" || status.kind === "blocked";

  useMountEffect(() => {
    const renew = () => setRenewal((previous) => previous + 1);

    const timer = setInterval(() => {
      if (AppState.currentState === "active") renew();
    }, RENEW_MS);

    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") renew();
    });

    return () => {
      clearInterval(timer);
      subscription.remove();

      if (activeHost.getSnapshot().kind === "pairing") {
        endActivity();

        return;
      }

      dimActivity(scheme);
    };
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- starts, renews, dims and ends the native Live Activity
  useEffect(() => {
    if (unreachable) {
      dimActivity(scheme);

      return;
    }

    if (sessions === undefined) return;

    showAttention({
      attention: splitAttention(sessions),
      host,
      scheme,
      renewal,
      storage: store.records,
    });
  }, [unreachable, sessions, host, scheme, renewal, store]);
}

/** The chat the activity last led with on this host, which its island and its Lock Screen headline open. */
export function readLeadingChat(storage: KeyValue): string | undefined {
  return storage.getString(LEADING_CHAT_KEY);
}

function showAttention({
  attention,
  host,
  scheme,
  renewal,
  storage,
}: {
  attention: Attention;
  host: HostAddress;
  scheme: ColorScheme;
  renewal: number;
  storage: KeyValue;
}): void {
  const lead = leadingChat(attention);

  if (lead === undefined) {
    endActivity();

    return;
  }

  if (readLeadingChat(storage) !== lead.id) storage.set(LEADING_CHAT_KEY, lead.id);
  lastLive = { host, attention };

  const content = JSON.stringify([host.url, scheme, attentionKey(attention)]);
  const previous = shown;

  if (previous?.content === content && previous.renewal === renewal) return;
  shown = { url: host.url, content, renewal };

  enqueue(async () => {
    const active = isLiveActivityActive(ACTIVITY);

    if (previous?.content === content && !active) return;
    const staleAt = Date.now() + STALE_AFTER_MS;
    const story = tellStory(attention, host, staleAt);

    if (story === undefined) return;
    const variants = activityVariants({ story, scheme });

    if (active && previous?.url === host.url) {
      await updateLiveActivity(ACTIVITY, variants, { staleDate: staleAt });

      return;
    }

    await startLiveActivity(variants, {
      activityName: ACTIVITY,
      deepLinkUrl: hostLink(host, LEADING_CHAT_PATH),
      staleDate: staleAt,
    });
  });
}

function dimActivity(scheme: ColorScheme): void {
  const last = lastLive;

  if (last === undefined) return;
  const content = JSON.stringify([last.host.url, scheme, "stale", attentionKey(last.attention)]);

  if (shown?.content === content) return;
  shown = { url: last.host.url, content, renewal: -1 };

  enqueue(async () => {
    if (!isLiveActivityActive(ACTIVITY)) return;
    const staleAt = Date.now() + STALE_NOW_MS;
    const story = tellStory(last.attention, last.host, staleAt);

    if (story === undefined) return;
    await updateLiveActivity(ACTIVITY, activityVariants({ story, scheme }), { staleDate: staleAt });
  });
}

function endActivity(): void {
  shown = undefined;
  lastLive = undefined;

  enqueue(async () => {
    if (isLiveActivityActive(ACTIVITY)) {
      await stopLiveActivity(ACTIVITY, { dismissalPolicy: "immediate" });
    }
  });
}

function enqueue(task: () => Promise<void>): void {
  queue = queue.then(task).catch(() => {
    shown = undefined;
  });
}
