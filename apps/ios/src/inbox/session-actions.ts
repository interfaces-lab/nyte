import { Alert } from "react-native";
import type { SessionInfo } from "@nyte-ai/sdk";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import type { HostStatus } from "../computers/host-status.ts";
import { toast } from "../ui/toast.tsx";

const BUSY = "Stop the agent first.";

interface SessionPatch {
  readonly name?: string;
  readonly pinned?: boolean;
  readonly archived?: boolean;
}

/** What a swipe or a long press on an Inbox row can do to its chat. Each needs the host, and says why not while it can't be reached. */
export interface SessionActions {
  readonly togglePin: (session: SessionInfo) => void;
  readonly rename: (session: SessionInfo) => void;
  /** Archives the chat, or brings an archived one back to the Inbox. */
  readonly toggleArchived: (session: SessionInfo) => void;
}

export function useSessionActions(status: HostStatus): SessionActions {
  const { client, host, newerHost } = useHost();
  const refusal = hostUnavailableReason(status, host.name);

  const update = (session: SessionInfo, failure: string, patch: SessionPatch) => {
    if (refusal !== undefined) {
      toast.error(failure, refusal);

      return;
    }

    client
      .session(session.id)
      .update(patch)
      .then((outcome) => {
        if (outcome.kind === "busy") toast.error(failure, BUSY);
      })
      .catch((cause: unknown) => toast.error(failure, describeHostError(cause, newerHost)));
  };

  return {
    togglePin: (session) =>
      update(session, session.pinned ? "Couldn't unpin" : "Couldn't pin", {
        pinned: !session.pinned,
      }),
    rename: (session) => {
      if (refusal !== undefined) {
        toast.error("Couldn't rename", refusal);

        return;
      }

      Alert.prompt(
        "Rename Chat",
        undefined,
        (entered) => {
          const name = entered?.trim() ?? "";

          if (name !== "") update(session, "Couldn't rename", { name });
        },
        "plain-text",
        session.name ?? "",
      );
    },
    toggleArchived: (session) =>
      update(session, session.archived ? "Couldn't unarchive" : "Couldn't archive", {
        archived: !session.archived,
      }),
  };
}
