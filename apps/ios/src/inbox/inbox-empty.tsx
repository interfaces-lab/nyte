import type { ComponentProps } from "react";
import { StyleSheet, View } from "react-native";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { OfflineEmptyState } from "../ui/offline-empty-state.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { InboxContent } from "./inbox-data.ts";
import { SessionRowsSkeleton } from "./session-rows-skeleton.tsx";

export function InboxEmpty({
  content,
  actions,
}: {
  content: Exclude<InboxContent, { kind: "rows" }>;
  actions: InboxActions;
}) {
  const { host } = useHost();
  let message: ComponentProps<typeof Unavailable>;

  switch (content.kind) {
    case "loading":
      return <SessionRowsSkeleton />;
    case "unreachable":
      return <OfflineEmptyState resource="chats" />;
    case "failed":
      message = {
        title: "Couldn’t load chats",
        systemImage: "exclamationmark.arrow.circlepath",
        actions: [{ label: "Try again", onPress: content.retry }],
      };
      break;
    case "empty":
      message = {
        title: `No chats on ${host.name}`,
        systemImage: "tray.fill",
        actions: [{ label: "New chat", prominent: true, onPress: () => actions.startAgent() }],
      };
      break;
    case "noMatches":
      message = {
        title: "No matching chats",
        description: "Try another name.",
        systemImage: "magnifyingglass",
      };
      break;
    case "nothingShown":
      message =
        content.show === "archived"
          ? { title: "Hold a chat and choose Archive", systemImage: "archivebox" }
          : {
              title: "No active chats",
              description:
                "Chats appear here while an agent is working, waiting for you or stopped by an error.",
              systemImage: "eye",
              actions: [{ label: "Show all chats", onPress: () => actions.show("all") }],
            };
      break;
    case "emptyProject":
      message = {
        title: content.active
          ? `No active chats in ${content.name}`
          : `No chats in ${content.name}`,
        systemImage: "folder.fill",
        actions: [{ label: "Show all folders", onPress: () => actions.chooseProject(undefined) }],
      };
      break;
  }

  return (
    <View style={frame.centered}>
      <html.div style={styles.centered}>
        <Unavailable {...message} />
      </html.div>
    </View>
  );
}

const frame = StyleSheet.create({
  centered: { flexGrow: 1, justifyContent: "center" },
});

const styles = css.create({
  centered: { display: "flex", flexDirection: "column" },
});
