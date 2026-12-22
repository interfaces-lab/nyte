import { useEffect } from "react";
import { useHost, useHostLive, useHostPresentation } from "../computers/host-context.tsx";
import { useChatNotifications } from "../inbox/chat-notification.ts";
import { useServerFeeds, withPinned } from "../inbox/server-feeds.tsx";
import { glanceWork } from "./activity-glance.ts";
import { useWorkActivity } from "./activity-sync.ts";
import { openPendingLink } from "./host-link.tsx";
import { publishIntentCatalog } from "./intent-catalog.ts";

export function HostSurfaces() {
  const { host, hosts, store } = useHost();
  const open = useHostLive();
  const unreachable = useHostPresentation(
    ({ status }) =>
      status.kind === "offline" || status.kind === "away" || status.kind === "blocked",
  );
  const feeds = useServerFeeds();
  const { roots, projects } = feeds;
  const ready = feeds.chats.status === "ready";

  useWorkActivity(
    host.id,
    feeds.chats.status === "ready" && feeds.activity.status === "ready"
      ? glanceWork({
          server: host.id,
          rows: withPinned(feeds.chats.data),
          records: feeds.activity.data.records,
        })
      : undefined,
    !unreachable,
  );
  useChatNotifications();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- shares the current server's chats and folders with App Intents
  useEffect(() => {
    if (ready && projects.kind === "ready") {
      publishIntentCatalog({ host, hosts, chats: roots, projects: projects.available });
    }
  }, [host, hosts, ready, roots, projects]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- opens the deep link held across a native host switch
  useEffect(() => {
    if (open) openPendingLink(host, store);
  }, [open, host, store]);

  return null;
}
