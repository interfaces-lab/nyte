import { useState } from "react";
import { Alert, Keyboard } from "react-native";
import { router } from "expo-router";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { ServerError } from "@nyte-ai/sdk/server";
import type { IdChat, IdTerminal, TerminalsListed, TerminalsTerminal } from "@nyte-ai/sdk/server";
import { describeError } from "../computers/connection.ts";
import { useConnection } from "../computers/host-context.tsx";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import { terminalTitle } from "./terminal-list.ts";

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
  readonly start: (
    place: { readonly folder: string; readonly chat?: IdChat },
    then?: (id: IdTerminal) => void,
  ) => void;
  readonly rename: (terminal: TerminalsTerminal) => void;
  readonly stop: (terminal: TerminalsTerminal) => void;
  readonly rerun: (terminal: TerminalsTerminal, then: () => void) => void;
  readonly close: (terminal: TerminalsTerminal) => void;
}

export function useTerminalActions(): TerminalActions {
  const connection = useConnection();
  const [starting, setStarting] = useState(false);

  return {
    starting,
    start: ({ folder, chat }, then) => {
      if (starting) return;
      const id: IdTerminal = `term_${crypto.randomUUID()}`;
      haptic("medium");
      setStarting(true);
      connection
        .call("terminals.start", {
          id,
          folder,
          columns: 80,
          rows: 24,
          ...(chat === undefined ? {} : { chat }),
        })
        .then(
          () => (then === undefined ? openTerminal(id, true) : then(id)),
          (cause: unknown) => toast.error("Couldn't start terminal", describeError(cause)),
        )
        .finally(() => setStarting(false));
    },
    rename: (terminal) =>
      Alert.prompt(
        "Rename Terminal",
        undefined,
        (entered) => {
          connection
            .call("terminals.rename", { id: terminal.id, title: entered?.trim() ?? "" })
            .catch((cause: unknown) => toast.error("Couldn't rename", describeError(cause)));
        },
        "plain-text",
        terminal.title ?? terminalTitle(terminal),
      ),
    stop: (terminal) => {
      haptic("medium");
      connection
        .call("terminals.stop", { id: terminal.id })
        .catch(ignoreGone)
        .catch((cause: unknown) => toast.error("Couldn't stop", describeError(cause)));
    },
    rerun: (terminal, then) => {
      connection
        .call("terminals.rerun", { id: terminal.id })
        .catch(ignoreConflict)
        .then(then)
        .catch((cause: unknown) => toast.error("Couldn't rerun", describeError(cause)));
    },
    close: (terminal) => {
      haptic("medium");
      void (async () => {
        if (terminal.exit === undefined) {
          await connection.call("terminals.stop", { id: terminal.id }).catch(ignoreGone);
        }
        await connection.call("terminals.remove", { id: terminal.id }).catch(ignoreGone);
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
