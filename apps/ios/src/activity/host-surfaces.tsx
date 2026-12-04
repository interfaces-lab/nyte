import { useEffect, useState } from "react";
import { AppState, useColorScheme } from "react-native";
import { useHost } from "../computers/host-context.tsx";
import { useLink, useSessions } from "../computers/live.ts";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { inProgress, needsInput } from "../inbox/sessions.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { openPendingLink } from "./host-link.tsx";
import { publishIntentCatalog } from "./intent-catalog.ts";
import { RENEW_MS, showWork } from "./live-activity.tsx";
import type { Work } from "./live-activity.tsx";

const INBOX_FIRST_PAGE = { parents: { kind: "roots" }, limit: 50 } as const;

/** What the connected host shows outside the app: the Live Activity, Siri and Shortcuts data, and a host link waiting on a switch. */
export function HostSurfaces() {
  const { client, connection, hosts, scope } = useHost();
  const link = useLink(client);
  const sessions = useSessions(client, INBOX_FIRST_PAGE)?.sessions;
  const folders = useRegistryFolders();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const [renewal, setRenewal] = useState(0);
  const linkKind = link.kind;

  useMountEffect(() => {
    openPendingLink(connection, scope);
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
      showWork({ work: { kind: "offline" }, host: connection, scheme, renewal: -1 });
    };
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- starts, renews and ends the native Live Activity
  useEffect(() => {
    const offline = linkKind === "away" || linkKind === "refused" || linkKind === "closed";

    if (!offline && sessions === undefined) return;
    const live = sessions?.filter((session) => !session.archived) ?? [];

    const work: Work = offline
      ? { kind: "offline" }
      : {
          kind: "live",
          working: live.filter(inProgress),
          attention: live.filter((session) => needsInput(session) && !inProgress(session)),
        };

    showWork({ work, host: connection, scheme, renewal });
  }, [linkKind, sessions, connection, scheme, renewal]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- writes the App Intents catalog to UserDefaults
  useEffect(() => {
    if (sessions === undefined || folders.kind !== "ready") return;
    publishIntentCatalog({ connection, hosts, sessions, projects: folders.ready });
  }, [connection, hosts, sessions, folders]);

  return null;
}
