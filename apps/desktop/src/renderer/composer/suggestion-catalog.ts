import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsListed } from "@nyte-ai/sdk/server";
import { useEffect, useState } from "react";
import { useCatalogFeed } from "../feeds/use-feed.ts";
import type { ComposerSuggestionCatalog } from "./composer-suggestions.tsx";

type CommandsRead =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly commands: readonly ExtensionsListed[] };

/**
 * What `/` offers in a folder: the server's commands from `commands.list`, read once, and the
 * folder's skills from `catalog.watch`, which follows the folder.
 */
export function useSuggestionCatalog(
  connection: Connection,
  folder: string | undefined,
): ComposerSuggestionCatalog {
  const catalog = useCatalogFeed(connection, folder);
  const [commands, setCommands] = useState<CommandsRead>({ status: "loading" });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the server's command list once per connection
  useEffect(() => {
    let current = true;
    connection.call("commands.list", {}).then(
      (listed) => {
        if (current) setCommands({ status: "ready", commands: listed.commands });
      },
      () => {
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
