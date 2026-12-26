import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsListed, ResourcesCatalog } from "@nyte-ai/sdk/server";
import { useEffect, useSyncExternalStore } from "react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { listenerSet } from "../lib/listener-set.ts";
import type { ComposerSuggestionCatalog } from "./use-suggestions.tsx";

type CommandsRead =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly commands: readonly ExtensionsListed[] };

const LOADING: CommandsRead = { status: "loading" };

const read = new WeakMap<Connection, CommandsRead>();

const reading = new WeakMap<Connection, Promise<void>>();

const listeners = listenerSet();

function readCommands(connection: Connection): void {
  if (reading.has(connection)) return;
  const keep = (next: CommandsRead): void => {
    reading.delete(connection);
    read.set(connection, next);
    listeners.notify();
  };

  reading.set(
    connection,
    connection.call("commands.list", {}).then(
      ({ commands }) => keep({ status: "ready", commands }),
      () => {
        const before = read.get(connection);

        keep(before?.status === "ready" ? before : { status: "error" });
      },
    ),
  );
}

export function useSuggestionCatalog(
  connection: Connection,
  catalog: FeedState<ResourcesCatalog>,
): ComposerSuggestionCatalog {
  const commands = useSyncExternalStore(listeners.subscribe, () => read.get(connection) ?? LOADING);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the server's command list once per connection, and again after it was away
  useEffect(() => {
    if (read.get(connection)?.status !== "ready") readCommands(connection);

    let open = connection.state.get().kind === "open";

    return connection.state.subscribe(() => {
      const wasOpen = open;

      open = connection.state.get().kind === "open";
      if (open && !wasOpen) readCommands(connection);
    });
  }, [connection]);

  return { ...listSuggestions(catalog, commands), load: () => readCommands(connection) };
}

function listSuggestions(
  catalog: FeedState<ResourcesCatalog>,
  commands: CommandsRead,
): ComposerSuggestionCatalog {
  if (catalog.status === "error" || commands.status === "error") return { status: "error" };
  if (catalog.status === "loading" || commands.status === "loading") return { status: "loading" };

  const skills = catalog.status === "ready" ? catalog.data.skills : [];

  return { status: "ready", data: { commands: commands.commands, skills } };
}
