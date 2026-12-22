import { useState } from "react";
import { Keyboard } from "react-native";
import { router } from "expo-router";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { ServerError } from "@nyte-ai/sdk/server";
import type { IdChat, IdTerminal, TerminalsListed, TerminalsTerminal } from "@nyte-ai/sdk/server";
import { describeError } from "../computers/connection.ts";
import { useConnection } from "../computers/host-context.tsx";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import { newTerminalId, START_SIZE } from "./terminal-list.ts";

export function useTerminals(): FeedState<TerminalsListed> {
  const connection = useConnection();

  return useSnapshotFeed(
    "terminals.watch",
    (signal) => connection.watch("terminals.watch", {}, { signal }),
    [connection],
  );
}

export function openTerminal(id: IdTerminal, take = false): void {
  Keyboard.dismiss();
  router.push({ pathname: "/terminal/[id]", params: take ? { id, take: "1" } : { id } });
}

export interface TerminalActions {
  readonly starting: boolean;
  readonly start: (place: { readonly folder: string; readonly chat?: IdChat }) => void;
  readonly stop: (terminal: TerminalsTerminal) => void;
  readonly rerun: (terminal: TerminalsTerminal) => void;
  readonly close: (terminal: TerminalsTerminal, then?: () => void) => void;
}

export function useTerminalActions(): TerminalActions {
  const connection = useConnection();
  const [starting, setStarting] = useState(false);

  return {
    starting,
    start: ({ folder, chat }) => {
      if (starting) return;
      const id = newTerminalId();
      haptic("medium");
      setStarting(true);
      connection
        .call("terminals.start", {
          id,
          folder,
          ...START_SIZE,
          ...(chat === undefined ? {} : { chat }),
        })
        .then(
          () => openTerminal(id, true),
          (cause: unknown) => toast.error("Couldn't start terminal", describeError(cause)),
        )
        .finally(() => setStarting(false));
    },
    stop: (terminal) => {
      haptic("medium");
      connection
        .call("terminals.stop", { id: terminal.id })
        .catch(ignoreGone)
        .catch((cause: unknown) => toast.error("Couldn't stop", describeError(cause)));
    },
    rerun: (terminal) => {
      connection
        .call("terminals.rerun", { id: terminal.id })
        .catch(ignoreConflict)
        .catch((cause: unknown) => toast.error("Couldn't rerun", describeError(cause)));
    },
    close: (terminal, then) => {
      haptic("medium");
      void (async () => {
        if (terminal.exit === undefined) {
          await connection.call("terminals.stop", { id: terminal.id }).catch(ignoreGone);
        }
        await connection.call("terminals.remove", { id: terminal.id }).catch(ignoreGone);
        then?.();
      })().catch((cause: unknown) => toast.error("Couldn't close terminal", describeError(cause)));
    },
  };
}

function ignoreGone(cause: unknown): undefined {
  if (cause instanceof ServerError && cause.code === "not_found") return undefined;
  throw cause;
}

function ignoreConflict(cause: unknown): undefined {
  if (cause instanceof ServerError && cause.code === "conflict") return undefined;
  throw cause;
}
