import { Settings } from "react-native";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { ChatsRow, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { chatDisplayTitle } from "@nyte-ai/sdk/view";
import type { SavedHost } from "../computers/connection.ts";
import { projectName } from "../composer/projects.ts";
import { activityAt } from "../inbox/sessions.ts";

const CATALOG_KEY = "NyteIntentCatalog";

const RECENT_CHATS = 20;

const CatalogHostSchema = Type.Object({
  server: Type.String(),
  name: Type.String(),
  chats: Type.Array(Type.Object({ id: Type.String(), title: Type.String() })),
  projects: Type.Array(Type.Object({ id: Type.String(), name: Type.String() })),
});

const CatalogSchema = Type.Object({
  active: Type.String(),
  hosts: Type.Array(CatalogHostSchema),
});

type CatalogHost = Static<typeof CatalogHostSchema>;

let written: string | undefined;

/**
 * Shares the recent chats and projects of `connection` with Siri, Spotlight and Shortcuts
 * (`plugins/app-intents/NyteAppIntents.swift` reads them). Each saved server keeps its last entry,
 * by its id, so an intent can open a chat on a server that isn't active.
 */
export function publishIntentCatalog({
  connection,
  hosts,
  chats,
  projects,
}: {
  connection: SavedHost;
  hosts: readonly SavedHost[];
  chats: readonly ChatsRow[];
  projects: readonly WorkspacesWorkspace[];
}): void {
  const current: CatalogHost = {
    server: connection.id,
    name: connection.name,
    chats: chats
      .toSorted((left, right) => activityAt(right) - activityAt(left))
      .slice(0, RECENT_CHATS)
      .map((chat) => ({ id: chat.id, title: chatDisplayTitle(chat) })),
    projects: projects.map((project) => ({ id: project.id, name: projectName(project) })),
  };

  const saved = new Set(hosts.map((host) => host.id));

  const others = readCatalogHosts().filter(
    (host) => host.server !== current.server && saved.has(host.server),
  );

  const text = JSON.stringify({ active: current.server, hosts: [current, ...others] });

  if (text === written) return;
  written = text;
  Settings.set({ [CATALOG_KEY]: text });
}

function readCatalogHosts(): readonly CatalogHost[] {
  const stored: unknown = Settings.get(CATALOG_KEY);

  if (typeof stored !== "string") return [];

  try {
    const catalog: unknown = JSON.parse(stored);

    return Value.Check(CatalogSchema, catalog) ? catalog.hosts : [];
  } catch {
    return [];
  }
}
