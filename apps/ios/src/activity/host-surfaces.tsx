import { useEffect } from "react";
import { useHost } from "../computers/host-context.tsx";
import { useSessions } from "../computers/live.ts";
import { useProjects } from "../composer/projects.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { useLiveActivitySync } from "./activity-sync.ts";
import { INBOX_WINDOW } from "./attention.ts";
import { openPendingLink } from "./host-link.tsx";
import { publishIntentCatalog } from "./intent-catalog.ts";

/** What the active host shows outside the app: the Live Activity, Siri and Shortcuts data, and a link waiting for this host. */
export function HostSurfaces() {
  useLiveActivitySync();
  useIntentCatalogSync();
  usePendingLink();

  return null;
}

function useIntentCatalogSync(): void {
  const { client, host, hosts } = useHost();
  const sessions = useSessions(client, INBOX_WINDOW)?.sessions;
  const folders = useProjects();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- writes the App Intents catalog to UserDefaults
  useEffect(() => {
    if (sessions === undefined || folders.kind !== "ready") return;
    publishIntentCatalog({ connection: host, hosts, sessions, projects: folders.available });
  }, [host, hosts, sessions, folders]);
}

function usePendingLink(): void {
  const { client, host, store } = useHost();

  useMountEffect(() => {
    const openWhenConnected = () => {
      if (client.link.snapshot().kind === "open") openPendingLink(host, store);
    };

    openWhenConnected();

    return client.link.subscribe(openWhenConnected);
  });
}
