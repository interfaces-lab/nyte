import { useEffect } from "react";
import { useHost, useHostLive, useHostPresentation } from "../computers/host-context.tsx";
import { useProjects } from "../composer/projects.ts";
import { useChatNotifications } from "../inbox/chat-notification.ts";
import { useWatchedChats } from "../inbox/inbox-data.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { glanceWork } from "./activity-glance.ts";
import { useWorkActivity } from "./activity-sync.ts";
import { openPendingLink } from "./host-link.tsx";
import { publishIntentCatalog } from "./intent-catalog.ts";
import { useAlertTaps } from "./push-alerts.ts";
import { usePushRegistration } from "./push-registration.ts";

/**
 * The active server's system surfaces, from the feeds the app already watches: its Live
 * Activity, its push registration, the chat cards and alert taps, the Shortcuts catalog and the
 * link held across a server switch.
 */
export function HostSurfaces() {
  const { host, hosts, store } = useHost();
  const open = useHostLive();
  const unreachable = useHostPresentation(
    ({ status }) =>
      status.kind === "offline" || status.kind === "away" || status.kind === "blocked",
  );
  const feeds = useServerFeeds();
  const { chats, ready } = useWatchedChats();
  const folders = useProjects();

  useWorkActivity(
    feeds.chats.status === "ready" && feeds.activity.status === "ready"
      ? glanceWork({
          server: host.id,
          rows: feeds.chats.data.chats,
          records: feeds.activity.data.records,
        })
      : undefined,
    !unreachable,
  );
  usePushRegistration();
  useAlertTaps();
  useChatNotifications();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- shares the current server's chats and folders with App Intents
  useEffect(() => {
    if (ready && folders.kind === "ready") {
      publishIntentCatalog({ connection: host, hosts, chats, projects: folders.available });
    }
  }, [host, hosts, ready, chats, folders]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- opens the deep link held across a native host switch
  useEffect(() => {
    if (open) openPendingLink(host, store);
  }, [open, host, store]);

  return null;
}
