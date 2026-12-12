import { useEffect } from "react";
import { useConnectionState } from "@nyte-ai/sdk/react";
import { useHost } from "../computers/host-context.tsx";
import { useProjects } from "../composer/projects.ts";
import { useWatchedChats } from "../inbox/inbox-data.ts";
import { useLiveActivitySync } from "./activity-sync.ts";
import { splitAttention } from "./attention.ts";
import { openPendingLink } from "./host-link.tsx";
import { publishIntentCatalog } from "./intent-catalog.ts";

/** The active host's Live Activity, Shortcuts catalog and pending link share its existing feeds. */
export function HostSurfaces() {
  const { connection, host, hosts, store } = useHost();
  const open = useConnectionState(connection).kind === "open";
  const { chats, marks, ready } = useWatchedChats();
  const folders = useProjects();
  useLiveActivitySync(ready ? splitAttention(chats, marks) : undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- shares the current host's chats and folders with App Intents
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
