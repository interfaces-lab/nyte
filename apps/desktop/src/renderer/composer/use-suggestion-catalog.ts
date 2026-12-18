import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsListed, ResourcesCatalog } from "@nyte-ai/sdk/server";
import { useEffect, useState } from "react";
import type { FeedState } from "@nyte-ai/sdk/react";
import type { ComposerSuggestionCatalog } from "./use-suggestions.tsx";

type CommandsRead =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly commands: readonly ExtensionsListed[] };

const listed = new WeakMap<Connection, Promise<readonly ExtensionsListed[]>>();

function listCommands(connection: Connection): Promise<readonly ExtensionsListed[]> {
  const kept = listed.get(connection);

  if (kept !== undefined) return kept;
  const reading = connection.call("commands.list", {}).then((answer) => answer.commands);
  const forget = (): void => {
    if (listed.get(connection) === reading) listed.delete(connection);
  };
  const leave = connection.state.subscribe(() => {
    if (connection.state.get().kind === "open") return;
    forget();
    leave();
  });

  listed.set(connection, reading);
  reading.catch(() => {
    forget();
    leave();
  });

  return reading;
}

const read = new WeakMap<Connection, CommandsRead>();

/**
 * What `/` offers in a folder: the server's commands from `commands.list`, read once per
 * connection and again after it reconnects, and the folder's skills from the screen's
 * `catalog.watch`, which follows the folder.
 */
export function useSuggestionCatalog(
  connection: Connection,
  catalog: FeedState<ResourcesCatalog>,
): ComposerSuggestionCatalog {
  const [commands, setCommands] = useState<CommandsRead>(
    () => read.get(connection) ?? { status: "loading" },
  );

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the server's command list once per connection
  useEffect(() => {
    let current = true;
    listCommands(connection).then(
      (list) => {
        const ready: CommandsRead = { status: "ready", commands: list };

        read.set(connection, ready);
        if (!current) return;
        setCommands((now) => (now.status === "ready" && now.commands === list ? now : ready));
      },
      () => {
        read.delete(connection);
        if (current) setCommands({ status: "error" });
      },
    );

    return () => {
      current = false;
    };
  }, [connection]);

  if (catalog.status === "error" || commands.status === "error") return { status: "error" };
  if (catalog.status === "loading" || commands.status === "loading") return { status: "loading" };

  const skills = catalog.status === "ready" ? catalog.data.skills : [];

  return { status: "ready", data: { commands: commands.commands, skills } };
}
