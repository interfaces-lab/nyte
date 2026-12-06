import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { signInToTailnet, tailnetSignInLabel } from "../computers/tailnet-sign-in.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import type { UnavailableAction } from "../ui/unavailable.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { InboxContent } from "./inbox-data.ts";
import { SessionRowsSkeleton } from "./session-rows-skeleton.tsx";

/** What the Inbox shows in place of rows: placeholders while the first page loads, or why there are none. */
export function InboxEmpty({
  content,
  status,
  copy,
  actions,
}: {
  content: Exclude<InboxContent, { kind: "rows" }>;
  status: HostStatus;
  copy: StatusCopy;
  actions: InboxActions;
}) {
  const hostName = useHost().host.name;

  switch (content.kind) {
    case "loading":
      return <SessionRowsSkeleton />;
    case "unreachable":
      return (
        <Centered>
          <Unavailable
            title={copy.title}
            description={copy.detail}
            systemImage={
              status.kind === "offline"
                ? "wifi.slash"
                : "desktopcomputer.trianglebadge.exclamationmark"
            }
            actions={recoveryActions(status, copy, actions)}
          />
        </Centered>
      );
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
            actions={[{ label: "Show All Agents", onPress: actions.showAll }]}
          />
        </Centered>
      );
    case "emptyProject":
      return (
        <Centered>
          <Unavailable
            title={`No agents in ${content.name}`}
            systemImage="folder.fill"
            actions={[
              { label: "Show All Projects", onPress: () => actions.chooseProject(undefined) },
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
    title: "Nothing active",
    description: "No agents here are working, waiting on you or stopped with an error.",
    systemImage: "bolt.fill",
  },
  archived: {
    title: "No archived agents",
    description: "Swipe left on an agent to archive it.",
    systemImage: "archivebox",
  },
} as const;

function recoveryActions(
  status: HostStatus,
  copy: StatusCopy,
  actions: InboxActions,
): readonly UnavailableAction[] {
  const signIn = tailnetSignInLabel(status);
  const recover: readonly UnavailableAction[] =
    signIn !== undefined
      ? [{ label: signIn, prominent: true, onPress: () => void signInToTailnet(actions.retry) }]
      : copy.action === "retry"
        ? [{ label: "Try Again", prominent: true, onPress: actions.retry }]
        : [];

  if (status.kind === "offline") return recover;

  return [...recover, { label: "Edit Host", onPress: actions.editHost }];
}

function Centered({ children }: { children: ReactNode }) {
  return <html.div style={styles.centered}>{children}</html.div>;
}

const styles = css.create({
  centered: { display: "flex", flexDirection: "column", flexGrow: 1, justifyContent: "center" },
});
