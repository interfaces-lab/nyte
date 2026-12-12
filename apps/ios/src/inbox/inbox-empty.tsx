import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";

import { OfflineEmptyState } from "../ui/offline-empty-state.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { InboxContent } from "./inbox-data.ts";
import { SessionRowsSkeleton } from "./session-rows-skeleton.tsx";

/** What the Inbox shows in place of rows: placeholders while the first page loads, or why there are none. */
export function InboxEmpty({
  content,
  actions,
}: {
  content: Exclude<InboxContent, { kind: "rows" }>;
  actions: InboxActions;
}) {
  const hostName = useHost().host.name;

  switch (content.kind) {
    case "loading":
      return <SessionRowsSkeleton />;
    case "unreachable":
      return <OfflineEmptyState resource="chats" />;
    case "empty":
      return (
        <Centered>
          <Unavailable
            title={`No agents on ${hostName}`}
            description="Start one and it shows up here."
            systemImage="tray.fill"
            actions={[{ label: "New Agent", prominent: true, onPress: () => actions.startAgent() }]}
          />
        </Centered>
      );
    case "noMatches":
      return (
        <Centered>
          <Unavailable
            title="No matching agents"
            description="Try another name."
            systemImage="magnifyingglass"
          />
        </Centered>
      );
    case "nothingShown":
      return (
        <Centered>
          <Unavailable
            {...NOTHING_SHOWN[content.show]}
            actions={[{ label: "Show all chats", onPress: () => actions.show("all") }]}
          />
        </Centered>
      );
    case "emptyProject":
      return (
        <Centered>
          <Unavailable
            title={
              content.active ? `No active chats in ${content.name}` : `No chats in ${content.name}`
            }
            systemImage="folder.fill"
            actions={[
              { label: "Show All Folders", onPress: () => actions.chooseProject(undefined) },
            ]}
          />
        </Centered>
      );
    default: {
      const exhaustive: never = content;

      return exhaustive;
    }
  }
}

const NOTHING_SHOWN = {
  active: {
    title: "No active chats",
    description:
      "Chats appear here while an agent is working, waiting for you or stopped by an error.",
    systemImage: "eye",
  },
  archived: {
    title: "No archived agents",
    description: "Touch and hold a chat to archive it.",
    systemImage: "archivebox",
  },
} as const;

function Centered({ children }: { children: ReactNode }) {
  return <html.div style={styles.centered}>{children}</html.div>;
}

const styles = css.create({
  centered: { display: "flex", flexDirection: "column", flexGrow: 1, justifyContent: "center" },
});
